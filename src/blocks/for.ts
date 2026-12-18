import {pendingRemoval} from '../template/removal'
import {EditRecord, ForBlock, ForBlockKey, ForBlockRenderFn, getIncrementalId, untrack, Updatable, UpdateQueue} from 'lupos'
import {MAX_UPDATE_PASSES} from '../core/scene-updater'
import type {PaintNode} from '../core/nodes/node'
import {PaintRangeMarker} from '../template/slot-range'
import {PaintRenderResult, PaintTemplateSlot} from '../template/template-slot'


/** The marker owns the tracking identity and physical sibling range. */
export class PaintForBlock<T> extends PaintRangeMarker implements Updatable {

	/** Preserve parent-before-child order in the shared Lupos queue. */
	readonly iid = getIncrementalId()

	/** The common block captures dependencies and commits key snapshots. */
	private loop: ForBlock<T, PaintRenderResult>

	/** Each row may supply zero or more roots. */
	private rows: PaintTemplateSlot[] = []

	/** Retain leaving rows by committed key until physical removal completes. */
	private keys: readonly unknown[] = []
	private leaving = new Map<unknown, PaintTemplateSlot[]>()

	/** Bound synchronous feedback from render callbacks. */
	private passes = 0

	constructor(context: unknown) {
		super()
		this.loop = new ForBlock(this, context, 'occurrence')
	}

	/** Replace the render function and its outer captures. */
	updateRenderFn(render: ForBlockRenderFn<T, PaintRenderResult>) {
		this.loop.updateRenderFn(render)
	}

	/** Apply the selector before rendering the next data snapshot. */
	updateKey(key: ForBlockKey<T>) {
		this.loop.updateKey(key)
	}

	/** Observe live paint data under the loop's own tracker. */
	updateData(data: Iterable<T>) {
		this.loop.updateData(data)
	}

	/** Accept older compiled paint loops. */
	setData(data: Iterable<T>, render: ForBlockRenderFn<T, PaintRenderResult>, key?: ForBlockKey<T>) {
		this.updateRenderFn(render)
		this.updateKey(key)
		this.updateData(data)
	}

	/** Re-establish dependencies on initial connection and after cached branches return. */
	protected override onAttach() {
		this.willUpdate()
	}

	/** Detached rows must stop receiving dependency notifications. */
	protected override onDetach() {
		untrack(this)
	}

	/** Share deduplication and scene completion with paint components. */
	willUpdate() {
		if (this.connected && !this.$disconnecting) {
			UpdateQueue.enqueue(this)
		}
	}

	/** Render all values before mutating the previous range. */
	update() {
		let scene = this.scene
		if (!scene) {
			return
		}

		try {
			if (++this.passes === 1) {
				UpdateQueue.whenComplete(() => {
					this.passes = 0
				})
			}
			else if (this.passes > MAX_UPDATE_PASSES) {
				throw new Error('Paint list updates did not settle.')
			}

			let {keys, results} = this.loop.renderItems(() => this.scene === scene)
			if (this.scene === scene) {
				this.reconcile(keys, results)
			}
		}
		catch (error) {
			scene.$updater.componentFailed(error)
		}
	}

	/** Retain matched row slots even when their indices and the item objects change. */
	private reconcile(keys: unknown[], results: PaintRenderResult[]) {
		let rows = this.rows
		let removed: number[] = []
		let created: PaintTemplateSlot[] = []
		let nodes: PaintNode[] = []

		try {
			let edits = this.loop.getEdits(keys)
			if (edits) {
				rows = this.matchRows(edits, keys, created, removed)
			}

			for (let i = 0; i < rows.length; i++) {
				rows[i].update(results[i])
				rows[i].collect(nodes)
			}

			this.range.replace(nodes)
		}
		catch (error) {
			for (let row of created) {
				row.dispose()
			}
			throw error
		}

		this.loop.commit(keys)

		for (let index of removed) {
			this.releaseRow(this.keys[index], this.rows[index])
		}

		this.rows = rows
		this.keys = keys
	}

	/** Repeated unkeyed occurrences leave and return in source order. */
	private releaseRow(key: unknown, row: PaintTemplateSlot) {
		let wait = pendingRemoval([...row.range.walkNodes()])
		if (!wait) {
			row.dispose()
			return
		}

		let rows = this.leaving.get(key)
		if (!rows) {
			this.leaving.set(key, rows = [])
		}
		rows.push(row)

		let release = () => {
			let index = rows.indexOf(row)
			if (index >= 0) {
				rows.splice(index, 1)
				if (!rows.length) {
					this.leaving.delete(key)
				}
				row.dispose()
			}
		}

		wait.then(release, release)
	}

	/** Only structural changes need an occurrence map and an edit record. */
	private matchRows(edits: EditRecord[], keys: unknown[], created: PaintTemplateSlot[], removed: number[]) {
		let rows: PaintTemplateSlot[] = []

		for (let edit of edits) {
			if (edit.toIndex === -1) {
				removed.push(edit.fromIndex)
			}
			else if (edit.fromIndex === -1) {
				let key = keys[edit.toIndex]
				let candidates = this.leaving.get(key)
				let row = candidates?.shift()

				if (!row) {
					row = new PaintTemplateSlot()
					created.push(row)
				}
				else if (!candidates?.length) {
					this.leaving.delete(key)
				}
				
				rows.push(row)
			}
			else {
				rows.push(this.rows[edit.fromIndex])
			}
		}

		return rows
	}

	/** Release retained callbacks after permanent removal. */
	dispose() {
		untrack(this)
		for (let row of this.rows) {
			row.dispose()
		}
		this.rows = []
		this.keys = []
		this.loop.dispose()
	}
}
