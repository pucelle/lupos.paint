import {JSONPatcher, ListMap, ListUtils, SetMap} from 'ff-kit'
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

	/** The identities removed or replaced by the remote transaction. */
	removed: Set<I>

	/** The edited nodes and their current ancestors that undo must preserve. */
	protectedNodes: Set<I>

	/** The nodes that a remote edit moved. Replay cannot move them back or use them as anchors. */
	moved: Set<I>

	/** Collections whose membership changed through a remote move or a skipped deletion. */
	changedCollections: SetMap<I, string>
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

	/** Whether the next replay commit belongs to this history. */
	private replaying = false

	/** Release both document subscriptions. */
	private unsubscribe: () => void

	constructor(modifier: DataModifier<D, T, I>, options: DataHistoryOptions = {}) {
		this.modifier = modifier

		this.options = {
			maxEntries: options.maxEntries ?? 100,
			maxBytes: options.maxBytes ?? Infinity,
			mergeInterval: options.mergeInterval ?? 500,
		}

		let offChange = modifier.$onCommit(result => this.record(result))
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
		return this.replay('undo')
	}

	/** Redo using the inverse captured by undo. */
	redo(): DataTransactionResult<I> | null {
		return this.replay('redo')
	}

	/** Keep the entry available if strict replay fails. */
	private replay(origin: 'undo' | 'redo'): DataTransactionResult<I> | null {
		let entry = (origin === 'undo' ? this.past : this.future).at(-1)
		if (!entry) {
			return null
		}

		this.replaying = true
		try {
			let result = this.modifier.apply(entry.patch, {origin, label: entry.label})

			// A merged edit can return to its initial value and publish no change.
			if (!result.patch.length) {
				this.record(result)
			}

			return result
		}
		finally {
			this.replaying = false
		}
	}

	/** Capture local edits, prune conflicts after remote work and reset after restore. */
	private record(result: DataTransactionResult<I>) {
		if (this.replaying) {

			// Finish both stacks before publishing to listeners that can edit again.
			this.replaying = false
			let undo = result.origin === 'undo'
			let from = undo ? this.past : this.future
			let to = undo ? this.future : this.past

			from.pop()
			
			if (result.undo.length) {
				to.push(this.entry(result.undo, result.label))
				this.trim()
			}
		}
		else if (result.origin === 'restore') {
			this.clear()
		}
		else if (result.origin === 'remote' && (this.past.length || this.future.length)) {
			let remote = this.indexRemote(result)

			// Each replay direction can discard a different set of dependent edits.
			let future = this.past.length && this.future.length
				? {
					...remote,
					removed: new Set(remote.removed),
					changedCollections: remote.changedCollections.clone(),
				}
				: remote

			this.past = this.subtract(this.past, remote)
			this.future = this.subtract(this.future, future)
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
		let changedCollections = new SetMap<I, string>()
		let removed = new Set<I>()
		let moved = new Set<I>()
		let protectedNodes = new Set<I>()

		for (let id of result.changedIds) {
			if (!this.modifier.has(id)) {
				removed.add(id)
				continue
			}

			// A protected ancestor already covers the rest of the path to the root.
			let current: I | null = id
			while (current !== null && !protectedNodes.has(current)) {
				protectedNodes.add(current)
				current = this.modifier.getParentId(current)
			}
		}

		for (let change of result.patch) {

			// Reusing an ID starts a new lifetime, including for descendants.
			if (change.type === 'insert' && this.structural(change)) {
				for (let id of this.modifier.$snapshotIds(change.value as D)) {
					removed.add(id)
				}
			}

			// A complete remote order supersedes earlier moves of its members.
			if (change.type === 'order' && this.structural(change)) {
				for (let member of change.after) {
					if ('id' in member) {
						moved.add(member.id as I)
					}
				}
			}

			if (change.type !== 'move') {
				continue
			}

			if (change.from) {
				changedCollections.add(change.from.id, change.from.path[0] as string)
			}
			if (this.structural(change) && 'id' in change.member) {
				moved.add(change.member.id as I)
			}
		}

		return {byOwner, removed, moved, protectedNodes, changedCollections}
	}

	/**
	 * Removes conflicting edits
	 * while preserving replay order and any associated collection cleanup.
	 */
	private subtract(entries: HistoryEntry<I>[], remote: RemoteChanges<I>): HistoryEntry<I>[] {
		let remaining: HistoryEntry<I>[] = []

		// Only a remote reparenting can make an otherwise valid replay cyclic.
		let parents = remote.changedCollections.keyCount() && entries.length ? new Map<I, I>() : undefined

		for (let i = entries.length - 1; i >= 0; i--) {
			let entry = entries[i]
			let patch = entry.patch
			let id = patch[0].id

			// A single item's fields already form an ordered JSON patch.
			if (patch.every(change => change.id === id && !this.structural(change))) {
				if (remote.removed.has(id)) {
					continue
				}

				let later = remote.byOwner.get(id)
				if (later) {
					patch = JSONPatcher.subtract(patch, later)
				}
			}
			else {
				patch = this.subtractMixed(patch, remote, parents)
			}

			// A replacement anchor can change a patch without shortening it.
			if (patch.length === entry.patch.length && patch.every((change, index) => change === entry.patch[index])) {

				// A remote commit ends the current group of local edits.
				entry.mergeKey = undefined
				remaining.push(entry)
			}
			else if (patch.length) {
				remaining.push(this.entry(patch, entry.label))
			}
		}

		return remaining.reverse()
	}

	/** Preserves replay order across structural edits and fields belonging to different items. */
	private subtractMixed(changes: DataPatch<I>, remote: RemoteChanges<I>, parents?: Map<I, I>): DataPatch<I> {
		let patch: DataPatch<I> = []
		let fields = this.remainingFields(changes, remote)
		let retained = true

		for (let change of changes) {
			if (this.structural(change)) {
				retained = this.keepStructural(change, remote, retained, parents)
				if (retained) {
					change = this.resolveAnchor(change, remote)
				}
				else if (change.type === 'move' || change.type === 'insert') {

					// Redo may create an optional collection immediately before populating it.
					let previous = patch.at(-1)
					if (previous?.type === 'set' && previous.id === change.id && previous.path[0] === change.path[0]) {
						patch.pop()
					}
				}
			}
			else {
				retained = !remote.removed.has(change.id) && fields.has(change)
			}

			if (retained) {
				patch.push(change)
			}
		}

		return patch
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
	private keepStructural(
		change: DataChange<I>,
		remote: RemoteChanges<I>,
		retained: boolean,
		parents?: Map<I, I>
	): boolean {
		let missing = remote.removed.has(change.id)
		if (change.type === 'insert' && remote.removed.size) {
			let ids = this.modifier.$snapshotIds(change.value as D)
			if (missing || ids.some(id => remote.removed.has(id))) {
				for (let id of ids) {
					remote.removed.add(id)
				}
				return false
			}
		}
		else if (missing) {
			return false
		}

		let member = change.path[1]
		if (change.type === 'delete' && typeof member === 'object' && 'id' in member) {
			if (remote.protectedNodes.has(member.id as I)) {

				// An earlier order cannot omit the child that must now stay in this collection.
				remote.changedCollections.add(change.id, change.path[0] as string)
				return false
			}

			return !remote.removed.has(member.id as I)
		}

		if (change.type === 'move' && 'id' in change.member) {
			let child = change.member.id as I
			if (remote.removed.has(child) || remote.moved.has(child) || change.from && remote.removed.has(change.from.id)) {
				return false
			}

			if (parents) {
				let expected = change.from?.id ?? change.id
				let source = parents.get(child) ?? expected
				if (source !== expected || change.from && this.modifier.$wouldCycle(child, change.id, parents)) {
					parents.set(child, source)
					return false
				}

				parents.set(child, change.id)
			}

			return true
		}

		// Cleanup of an optional collection belongs to the preceding removal or move.
		let cleanup = change.type === 'delete' && change.path.length === 1
		if (cleanup && !retained) {
			return false
		}

		// A superseded move can leave a member outside this earlier permutation.
		if (change.type === 'order' && change.after.some(item =>
			'id' in item && (remote.removed.has(item.id as I) || remote.moved.has(item.id as I))
		)) {
			return false
		}

		if (cleanup || change.type === 'order' || change.type === 'set') {
			return !remote.changedCollections.has(change.id, change.path[0] as string)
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
