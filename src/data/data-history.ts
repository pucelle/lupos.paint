import {JSONPatcher, ListMap, ListUtils} from 'ff-kit'
import type {DataModifier} from './data-modifier'
import type {DataChange, DataId, DataPatch, DataTransactionResult} from './types'


/** Bounds and coalescing policy for local history. */
export interface DataHistoryOptions {

	/** Maximum retained undo and redo entries combined. */
	maxEntries?: number

	/** Optional budget measured as serialized UTF-8 bytes. */
	maxBytes?: number

	/** Maximum delay between commits sharing a merge key, in milliseconds. */
	mergeInterval?: number
}

/** Only the next replay direction is needed. Replay captures the opposite patch. */
interface HistoryEntry<I extends DataId> {

	/** Inverse to execute on the next undo or redo. */
	patch: DataPatch<I>

	/** Time of the last local edit. */
	time: number

	/** Continuous edit identifier. */
	mergeKey?: string

	/** Description of the committed action. */
	label?: string

	/** Serialized size when byte limits are enabled. */
	bytes: number
}


/** Represents the conflicts a remote commit introduces for both undo and redo. */
interface RemoteChanges<I extends DataId> {

	/** The field and collection changes for each owner in patch order. */
	byOwner: Map<I, DataPatch<I>>

	/** The identifiers of nodes removed from the document. */
	removed: Set<I>

	/** The edited nodes and their current ancestors that undo must preserve. */
	protectedNodes: Set<I>

	/** The nodes that a remote edit moved. Replay cannot move them back or use them as anchors. */
	moved: Set<I>

	/** The identifiers of parents whose children moved to another parent. */
	sources: Set<I>
}


/** Local history management. */
export class DataHistory<D extends object, T extends string, I extends DataId> {

	/** Live editor used for atomic replay. */
	private modifier: DataModifier<D, T, I>

	/** Retention and merge policy. */
	private options: Required<DataHistoryOptions>

	/** Local edits awaiting undo. */
	private past: HistoryEntry<I>[] = []

	/** Undone edits awaiting redo. */
	private future: HistoryEntry<I>[] = []

	/** Release both document subscriptions. */
	private unsubscribe: () => void

	constructor(modifier: DataModifier<D, T, I>, options: DataHistoryOptions = {}) {
		this.modifier = modifier

		this.options = {
			maxEntries: options.maxEntries ?? 100,
			maxBytes: options.maxBytes ?? Infinity,
			mergeInterval: options.mergeInterval ?? 500,
		}

		let offChange = modifier.onChange(result => this.record(result))
		let offClear = modifier.onClear(() => this.clear())

		this.unsubscribe = () => {
			offChange()
			offClear()
		}
	}

	/** Whether a local action can be undone. */
	canUndo(): boolean {
		return this.past.length > 0
	}

	/** Whether an undone action can be restored. */
	canRedo(): boolean {
		return this.future.length > 0
	}

	/** Undo the most recent surviving local action. */
	undo(): DataTransactionResult<I> | null {
		return this.replay(this.past, this.future, 'undo')
	}

	/** Redo using the inverse captured by undo. */
	redo(): DataTransactionResult<I> | null {
		return this.replay(this.future, this.past, 'redo')
	}

	/** Keep the entry available if strict replay fails. */
	private replay(
		from: HistoryEntry<I>[],
		to: HistoryEntry<I>[],
		origin: 'undo' | 'redo'
	): DataTransactionResult<I> | null {
		let entry = from.at(-1)
		if (!entry) {
			return null
		}

		let result = this.modifier.apply(entry.patch, {origin, label: entry.label})

		from.pop()

		if (result.undo.length) {
			to.push(this.entry(result.undo, entry.label))
			this.trim()
		}

		return result
	}

	/** Capture local edits, prune conflicts after remote work and reset after restore. */
	private record(result: DataTransactionResult<I>) {
		if (result.origin === 'restore') {
			this.clear()
		}
		else if (result.origin === 'remote') {
			let remote = this.indexRemote(result)

			this.past = this.subtract(this.past, remote)
			this.future = this.subtract(this.future, remote)
		}
		else if (result.origin === 'local') {
			let previous = this.past.at(-1)
			let undo = result.undo

			if (!this.future.length && result.mergeKey && previous?.mergeKey === result.mergeKey
				&& Date.now() - previous.time <= this.options.mergeInterval
			) {
				this.past.pop()
				undo = [...undo, ...previous.patch]
			}

			this.future = []
			this.past.push(this.entry(undo, result.label, result.mergeKey))
			this.trim()
		}
	}

	/** Compact within each owner. Never merge writes to different nodes. */
	private entry(changes: DataPatch<I>, label?: string, mergeKey?: string): HistoryEntry<I> {
		let patch: DataPatch<I> = []

		for (let start = 0; start < changes.length;) {
			let end = start + 1

			while (end < changes.length && changes[end].id === changes[start].id) {
				end++
			}

			let run = changes.slice(start, end)

			for (let change of JSONPatcher.compact(run)) {
				patch.push(change)
			}

			start = end
		}

		let bytes = Number.isFinite(this.options.maxBytes) ? new TextEncoder().encode(JSON.stringify(patch)).length : 0
		return {patch, label, mergeKey, time: Date.now(), bytes}
	}

	/** Indexes a remote patch for conflict checks while preserving each item's edit order. */
	private indexRemote(result: DataTransactionResult<I>): RemoteChanges<I> {
		let byOwner = ListUtils.groupToMap(result.patch, change => [change.id, change])
		let sources = new Set<I>()
		let removed = new Set<I>()
		let moved = new Set<I>()
		let protectedNodes = new Set<I>()

		for (let id of result.changedIds) {
			if (!this.modifier.has(id)) {
				removed.add(id)
				continue
			}

			protectedNodes.add(id)

			for (let parent of this.modifier.walkAncestors(id)) {
				protectedNodes.add(this.modifier.idOf(parent))
			}
		}

		for (let change of result.patch) {
			if (change.type !== 'move') {
				continue
			}

			if (change.from) {
				sources.add(change.from.id)
			}
			if (this.structural(change) && 'id' in change.member) {
				moved.add(change.member.id as I)
			}
		}

		return {byOwner, removed, moved, protectedNodes, sources}
	}

	/**
	 * Removes conflicting edits
	 * while preserving replay order and any associated collection cleanup.
	 */
	private subtract(entries: HistoryEntry<I>[], remote: RemoteChanges<I>): HistoryEntry<I>[] {
		let remaining: HistoryEntry<I>[] = []

		for (let entry of entries) {
			let patch: DataPatch<I> = []
			let fields = this.remainingFields(entry.patch, remote)
			let retained = true

			for (let change of entry.patch) {
				if (remote.removed.has(change.id)) {
					retained = false
				}
				else if (this.structural(change)) {
					retained = this.keepStructural(change, remote, retained)
					if (retained) {
						change = this.resolveAnchor(change, remote)
					}
				}
				else {
					retained = fields.has(change)
				}

				if (retained) {
					patch.push(change)
				}
			}

			if (patch.length) {
				remaining.push(this.entry(patch, entry.label))
			}
		}

		return remaining
	}

	/** Subtract an item's full sequence so skipped operations can invalidate later positions. */
	private remainingFields(patch: DataPatch<I>, remote: RemoteChanges<I>): Set<DataChange<I>> {
		let groups = new ListMap<I, DataChange<I>>()

		for (let change of patch) {
			if (!this.structural(change)) {
				groups.add(change.id, change)
			}
		}

		let fields = new Set<DataChange<I>>()

		for (let [id, group] of groups.entries()) {
			let later = remote.byOwner.get(id)
			for (let change of later ? JSONPatcher.subtract(group, later) : group) {
				fields.add(change)
			}
		}

		return fields
	}

	/** Returns whether a structural edit preserves remote moves and edited subtrees. */
	private keepStructural(change: DataChange<I>, remote: RemoteChanges<I>, retained: boolean): boolean {
		let member = change.path[1]
		if (change.type === 'delete' && typeof member === 'object' && 'id' in member) {
			return !remote.protectedNodes.has(member.id as I) && !remote.removed.has(member.id as I)
		}

		if (change.type === 'move' && 'id' in change.member) {
			return !remote.removed.has(change.member.id as I)
				&& !remote.moved.has(change.member.id as I)
				&& !(change.from && remote.removed.has(change.from.id))
		}

		// Cleanup of an optional collection belongs to the preceding removal or move.
		let cleanup = change.type === 'delete' && change.path.length === 1
		if (cleanup && !retained) {
			return false
		}

		if (cleanup || change.type === 'order') {
			return !remote.sources.has(change.id)
				&& !remote.byOwner.get(change.id)?.some(next => next.path[0] === change.path[0])
		}

		return true
	}

	/**
	 * Resolves a placement anchor,
	 * falling back to appending if the original sibling moved or disappeared.
	 */
	private resolveAnchor(change: DataChange<I>, remote: RemoteChanges<I>): DataChange<I> {
		if ((change.type === 'move' || change.type === 'insert') && typeof change.position === 'object') {
			let anchor = 'before' in change.position ? change.position.before : change.position.after

			if ('id' in anchor && (remote.removed.has(anchor.id as I) || remote.moved.has(anchor.id as I))) {
				return {...change, position: -1}
			}
		}

		return change
	}

	/** Structural operations use tree identity instead of ordinary JSON identity. */
	private structural(change: DataChange<I>): boolean {
		let key = change.path[0]
		return typeof key === 'string' && this.modifier.$isChildKey(key)
	}

	/** Evict the oldest past or most distant future until both budgets hold. */
	private trim() {
		let bytes = 0

		if (Number.isFinite(this.options.maxBytes)) {
			for (let entry of [...this.past, ...this.future]) {
				bytes += entry.bytes
			}
		}

		while (this.past.length + this.future.length > this.options.maxEntries || bytes > this.options.maxBytes) {
			let entry = this.past.shift() ?? this.future.shift()
			if (!entry) {
				break
			}
			bytes -= entry.bytes
		}
	}

	/** Forget both directions without touching the document. */
	clear() {
		this.past = []
		this.future = []
	}

	/** Stop observing this document. */
	dispose() {
		this.unsubscribe()
		this.clear()
	}
}
