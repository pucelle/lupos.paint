import {reportUpdateError} from '../core/scene-updater'
import {pendingRemoval} from '../transitions/removal'
import {DIRECT_PART_CHANGE, EditRecord, ForBlock, ForBlockKey, ForBlockRenderFn, getIncrementalId, IN_DEV, Part, PartCallbackParameterMask, PartPositionType, untrack, Updatable, UpdateQueue} from 'lupos'
import {PaintComment} from '../core/nodes/comment'
import {PaintProjectionRange} from '../template/projection-range'
import {PaintRenderResult, PaintTemplateSlot} from '../template/template-slot'


/** Represents a loop that tracks its dependencies and renders rows before a marker. */
export class PaintForBlock<T> implements Part, Updatable {

	/** The marker immediately after the repeated rows. */
	readonly marker = new PaintComment()

	/** The range of sibling nodes occupied by the rows. */
	readonly range = new PaintProjectionRange(null, this.marker)

	/** Whether the enclosing template is connected, regardless of the marker's position. */
	private connected = false

	/** Preserve parent-before-child order in the shared Lupos queue. */
	readonly iid = getIncrementalId()

	/** The common block captures dependencies and commits key snapshots. */
	private loop: ForBlock<T, PaintRenderResult, PaintTemplateSlot>

	/** Each row may supply zero or more roots. */
	private rows: PaintTemplateSlot[] = []

	constructor(context: unknown) {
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

	/** Called after connection. Restores the loop's retained rows. */
	afterConnectCallback(param: PartCallbackParameterMask | 0) {
		if (this.connected) {
			return
		}

		this.connected = true
		this.willUpdate()

		for (let row of this.rows) {
			row.afterConnectCallback(param)
		}
	}

	/**
	 * Called before disconnection.
	 * Stops tracking the loop and disconnects its rows as direct children.
	 */
	beforeDisconnectCallback(param: PartCallbackParameterMask | 0) {
		if (this.connected) {
			this.connected = false
			untrack(this)
		}

		return PaintTemplateSlot.disconnectSlots(this.rows, param, PartPositionType.DirectChildNode)
	}

	/** Share deduplication and scene completion with paint components. */
	willUpdate() {
		if (this.connected) {
			UpdateQueue.enqueue(this)
		}
	}

	/** Render all values before mutating the previous range. */
	update() {
		if (!this.connected) {
			return
		}

		try {
			if (IN_DEV) {
				UpdateQueue.$checkUpdateLoop(this)
			}

			let {keys, results} = this.loop.renderItems()
			this.reconcile(keys, results)
		}
		catch (error) {
			reportUpdateError(this.marker, error)
		}
	}

	/** Retain matched row slots even when their indices and the item objects change. */
	private reconcile(keys: unknown[], results: PaintRenderResult[]) {
		let edits = this.loop.getEdits(keys)
		if (!edits) {
			this.updateRows(this.rows, results)
			this.range.$replaceRows(this.rows)
			return
		}

		let removed: number[] = []
		let created: PaintTemplateSlot[] = []
		let rows = this.matchRows(edits, keys, created, removed)

		// Finish updating all rows before starting any leaves in case a row update throws.
		this.updateRows(rows, results)

		for (let index of removed) {
			this.rows[index].leave()
		}

		// Mark leaving roots before replacing the range
		// so they stay attached during their transitions.
		this.range.$replaceRows(rows, edits)

		if (this.connected) {
			for (let row of created) {
				row.afterConnectCallback(DIRECT_PART_CHANGE)
			}
		}

		// The removed indices refer to keys from the previous update.
		for (let index of removed) {
			let row = this.rows[index]
			this.loop.releaseRow(index, row, pendingRemoval(row.range.walkNodes()), disposeRow)
		}

		this.loop.commit(keys)
		this.rows = rows
	}

	/** Updates row content, which can replace the root nodes even when the key stays the same. */
	private updateRows(rows: PaintTemplateSlot[], results: PaintRenderResult[]) {
		for (let i = 0; i < rows.length; i++) {
			rows[i].update(results[i])
		}
	}

	/** Only structural changes need an occurrence map and an edit record. */
	private matchRows(edits: EditRecord[], keys: unknown[], created: PaintTemplateSlot[], removed: number[]) {
		let rows: PaintTemplateSlot[] = []

		for (let edit of edits) {
			if (edit.toIndex === -1) {
				removed.push(edit.fromIndex)
			}
			else if (edit.fromIndex === -1) {
				let row = this.loop.takeLeaving(keys[edit.toIndex]) ?? new PaintTemplateSlot()
				created.push(row)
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
		this.connected = false
		untrack(this)
		for (let row of this.rows) {
			row.dispose()
		}
		this.rows = []
		this.loop.dispose()
	}
}


/** Disposes a row after all its roots finish leaving. */
function disposeRow(row: PaintTemplateSlot) {
	row.dispose()
}
