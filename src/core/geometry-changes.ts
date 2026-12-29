import {runUntracked, trackSet, trackSetOne} from 'lupos'
import type {PaintElement} from './nodes/element'
import {NotificationKey} from './notification-keys'


/** The first observed output on an element in this batch. */
interface PreviousValue {

	/** Getter name used to compare the final value. */
	key: NotificationKey

	/** Snapshot from the first write in the batch. */
	previous: unknown
}


/** Promote the first snapshot to a map only when another output joins. */
type PendingChange = PreviousValue | Map<NotificationKey, unknown>


/** A single key avoids a list allocation for the common case. */
type ChangedKeys = NotificationKey | NotificationKey[]


/** Batch subscribed outputs until all branches have their bounds and world transforms. */
export class PaintGeometryChanges {

	/** Keep only the first value when layout retries before publication. */
	private pending = new Map<PaintElement, PendingChange>()

	/** Retain only the class and names for non-settling scene diagnostics. */
	private lastType: Function | null = null
	private lastKeys: ChangedKeys | '' = ''

	/** Format the diagnostic only when the pass limit is reached. */
	get lastChange() {
		if (!this.lastType) {
			return ''
		}

		let keys = typeof this.lastKeys === 'string' ? this.lastKeys : this.lastKeys.join(', ')
		return this.lastType.name + '.' + keys
	}

	/** Forget diagnostics without dropping any newer pending batch. */
	resetDiagnostic() {
		this.lastType = null
		this.lastKeys = ''
	}

	/** Record an observed output. Resolve its subscribers again at publication after any moves. */
	record(element: PaintElement, key: NotificationKey, previous: unknown) {
		let changes = this.pending.get(element)
		
		// A single change.
		if (!changes) {
			this.pending.set(element, {key, previous})
			return
		}

		// Multiple changes.
		if (changes instanceof Map) {
			if (!changes.has(key)) {
				changes.set(key, previous)
			}
			
			return
		}

		// Upgrade single to multiple changes.
		if (changes.key !== key) {
			let values = new Map<NotificationKey, unknown>()
			values.set(changes.key, changes.previous)
			values.set(key, previous)
			this.pending.set(element, values)
		}
	}

	/** A disconnected source may outlive its old scene. */
	detach(element: PaintElement) {
		let changes = this.pending.get(element)
		if (changes) {
			this.pending.delete(element)

			// Reading pending geometry must not subscribe the effect that removed this element.
			runUntracked(() => this.notify(element, changes))
		}
	}

	/** 
	 * Notify bunched changes once per source,
	 * retaining writes made by notification callbacks.
	 */
	publish() {
		if (!this.pending.size) {
			return
		}

		let batch = this.pending
		this.pending = new Map()

		for (let [element, changes] of batch) {
			this.notify(element, changes)
		}
	}

	/** Notify each element once with the outputs that changed during this batch. */
	private notify(element: PaintElement, changes: PendingChange) {
		let keys = changedKeys(element, changes)
		if (keys === null) {
			return
		}

		this.lastType = element.constructor
		this.lastKeys = keys

		if (typeof keys === 'string') {
			trackSetOne(element, keys)
		}
		else {
			trackSet(element, ...keys)
		}
	}

	/** Cancel unpublished changes when the scene is destroyed. */
	clear() {
		this.pending.clear()
		this.resetDiagnostic()
	}
}


/** Compare final geometry and allocate a list only for a second changed key. */
function changedKeys(element: PaintElement, changes: PendingChange): ChangedKeys | null {
	if (!(changes instanceof Map)) {
		return changed(element, changes.key, changes.previous) ? changes.key : null
	}

	let keys: ChangedKeys | null = null

	for (let [key, previous] of changes) {
		if (!changed(element, key, previous)) {
			continue
		}

		if (keys === null) {
			keys = key
		}
		else if (typeof keys === 'string') {
			keys = [keys, key]
		}
		else {
			keys.push(key)
		}
	}

	return keys
}


/** A speculative value may have returned to its original geometry. */
function changed(element: PaintElement, key: NotificationKey, previous: unknown) {

	// Keep the frequent world transform read fast after mixed property lookups.
	let value = key === NotificationKey.WorldTransform
		? element.worldTransform
		: element[key as keyof PaintElement] as any

	return previous !== value && !(value && previous && value.equals?.(previous))
}
