import {beginTrack, endTrack, getEditRecord, getIncrementalId, trackGet, untrack, Updatable, UpdateQueue} from 'lupos'
import {MAX_UPDATE_PASSES} from '../core/scene-updater'
import type {PaintNode} from '../core/nodes/node'
import {PaintRangeMarker, sameItems} from './slot-range'
import {PaintContent, PaintTemplateSlot} from './template-slot'


/** Select an explicit identity, or use the item itself. */
type Key<T> = keyof T | ((item: T) => unknown) | null | undefined

/** Compiled inline loop body or a caller-provided renderer. */
type Renderer<T> = (item: T, index: number) => PaintContent


/** Reconcile independently tracked rows before the scene starts measuring. */
export class PaintForBlock<T> extends PaintRangeMarker implements Updatable {

	/** Preserve owner-before-descendant order in the shared Lupos queue. */
	readonly iid = getIncrementalId()

	/** Original owner of the render and key callbacks. */
	private context: unknown

	/** Latest iterable, read under this block's tracker. */
	private iterable: Iterable<T> = []

	/** Latest item renderer. */
	private render!: Renderer<T>

	/** Optional identity selector. */
	private key: Key<T>

	/** Previous keys are snapshots, independent of later item mutations. */
	private keys: unknown[] = []

	/** Each item can render zero or more roots. */
	private rows: PaintTemplateSlot[] = []

	/** Bound synchronous feedback from render callbacks. */
	private passes = 0

	constructor(context: unknown) {
		super()
		this.context = context
	}

	/** The parent supplies new lexical captures without taking over row dependencies. */
	setData(data: Iterable<T>, render: Renderer<T>, key?: Key<T>) {
		this.iterable = data
		this.render = render
		this.key = key
		this.willUpdate()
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
		if (this.connected && !this.disconnecting) {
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

			let {keys, results} = this.renderItems()
			if (this.scene === scene) {
				this.reconcile(keys, results)
			}
		}
		catch (error) {
			scene.updater.componentFailed(error)
		}
	}

	/** Capture array mutations, key reads and row inputs, excluding synchronization. */
	private renderItems() {
		let failed = true
		let tracker = beginTrack(this)
		try {
			if (typeof this.iterable === 'object' && this.iterable !== null) {
				trackGet(this.iterable, '')
			}

			let items = Array.from(this.iterable)
			let keys = this.key == null ? items : items.map(item => this.getKey(item))
			let results = items.map((item, index) => this.render.call(this.context, item, index))
			failed = false
			return {keys, results}
		}
		finally {
			if (!failed && tracker.dependencies.keyCount() === 0) {
				untrack(this)
			}
			endTrack(failed || !this.connected)
		}
	}

	/** Property keys are implicit reads that the source transformer cannot see. */
	private getKey(item: T) {
		let key = this.key!
		if (typeof key === 'function') {
			return key.call(this.context, item)
		}

		if (typeof item === 'object' && item !== null) {
			trackGet(item, key)
		}
		return item[key]
	}

	/** Retain matched row slots even when their indices and the item objects change. */
	private reconcile(keys: unknown[], results: PaintContent[]) {
		if (this.key != null && new Set(keys).size !== keys.length) {
			throw new Error('Duplicate key in <lu:for>. Each explicit key must be unique.')
		}

		let rows = this.rows
		let removed: PaintTemplateSlot[] = []
		let created: PaintTemplateSlot[] = []
		let nodes: PaintNode[] = []

		try {
			if (!sameItems(this.keys, keys)) {
				rows = this.matchRows(keys, created, removed)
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

		this.keys = keys
		this.rows = rows
		for (let row of removed) {
			row.dispose()
		}
	}

	/** Only structural changes need an occurrence map and an edit record. */
	private matchRows(keys: unknown[], created: PaintTemplateSlot[], removed: PaintTemplateSlot[]) {
		let rows: PaintTemplateSlot[] = []
		for (let edit of getEditRecord(this.keys, keys)) {
			if (edit.toIndex === -1) {
				removed.push(this.rows[edit.fromIndex])
			}
			else if (edit.fromIndex === -1) {
				let row = new PaintTemplateSlot()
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
		this.keys = []
	}
}
