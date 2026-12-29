import {pendingRemoval} from '../template/removal'
import {DIRECT_PART_CHANGE, EditRecord, ForBlock, ForBlockKey, ForBlockRenderFn, getIncrementalId, IN_DEV, PartCallbackParameterMask, PartPositionType, untrack, Updatable, UpdateQueue} from 'lupos'
import {PaintRangeMarker} from '../template/slot-range'
import {PaintRenderResult, PaintTemplateSlot} from '../template/template-slot'


/** The marker owns the tracking identity and physical sibling range. */
export class PaintForBlock<T> extends PaintRangeMarker implements Updatable {

	/** Preserve parent-before-child order in the shared Lupos queue. */
	readonly iid = getIncrementalId()

	/** The common block captures dependencies and commits key snapshots. */
	private loop: ForBlock<T, PaintRenderResult, PaintTemplateSlot>

	/** Each row may supply zero or more roots. */
	private rows: PaintTemplateSlot[] = []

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

	/** Restore retained rows when the enclosing template returns. */
	afterConnectCallback(param: PartCallbackParameterMask | 0) {
		for (let row of this.rows) {
			row.afterConnectCallback(param)
		}
	}

	/** A loop leaves at the same position as its visible rows. */
	beforeDisconnectCallback(param: PartCallbackParameterMask | 0) {
		return PaintTemplateSlot.disconnectSlots(this.rows, param, PartPositionType.DirectChildNode)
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
			if (IN_DEV) {
				UpdateQueue.$checkUpdateLoop(this)
			}

			let {keys, results} = this.loop.renderItems()
			this.reconcile(keys, results)
		}
		catch (error) {
			scene.$updater.componentFailed(error)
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

		// Finish updates before starting any leaves in case a row throws.
		this.updateRows(rows, results)

		for (let index of removed) {
			this.rows[index].leave()
		}

		// Mark leaving roots before the range detaches removed nodes.
		this.range.$replaceRows(rows, edits)

		if (this.connected) {
			for (let row of created) {
				row.afterConnectCallback(DIRECT_PART_CHANGE)
			}
		}

		// Removed indices refer to the previous key snapshot.
		for (let index of removed) {
			let row = this.rows[index]
			this.loop.releaseRow(index, row, pendingRemoval(row.range.walkNodes()), disposeRow)
		}

		this.loop.commit(keys)
		this.rows = rows
	}

	/** Inputs can replace a row's roots even while its key stays the same. */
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
		untrack(this)
		for (let row of this.rows) {
			row.dispose()
		}
		this.rows = []
		this.loop.dispose()
	}
}


/** Release a row once all its roots have finished leaving. */
function disposeRow(row: PaintTemplateSlot) {
	row.dispose()
}
