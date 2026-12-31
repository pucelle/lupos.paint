/** One potential gesture awaiting a threshold or hold. */
interface Candidate {

	/** The order of precedence among ready gestures. */
	readonly $priority: number

	/** Releases this gesture's pending or active contact. */
	cancel: () => void

	/** Returns whether the current movement can start this gesture. */
	$ready(distance: number): boolean
}


/**
 * Coordinates gestures that compete for the same pointer.
 * For example, a resize handle takes precedence over panning the view.
 */
export class ViewInteractions {

	/** Each contact holds pending draggers in priority order or the active owner's cancel callback. */
	private pointers = new Map<number, Candidate[] | (() => void)>()

	/** One destination-picking tool per view, independent of physical pointer IDs. */
	private tracker?: () => void

	/** @internal Arm or release a free movement tool. */
	$track(cancel: () => void, active: boolean): boolean {
		if (active && this.tracker) {
			return false
		}

		if (active || this.tracker === cancel) {
			this.tracker = active ? cancel : undefined
		}

		return true
	}

	/** @internal Register before recognizing movement. */
	$register(id: number, candidate: Candidate): boolean {
		let list = this.pointers.get(id)
		if (typeof list === 'function') {
			return false
		}

		if (!list) {
			this.pointers.set(id, [candidate])
		}
		else {
			let index = list.length

			while (index > 0 && list[index - 1].$priority < candidate.$priority) {
				list[index] = list[index - 1]
				index--
			}

			list[index] = candidate
		}

		return true
	}

	/** @internal Returns whether this ready gesture has precedence for the contact. */
	$canClaim(id: number, cancel: () => void, distance: number, held: boolean): boolean {
		let list = this.pointers.get(id)
		if (!Array.isArray(list)) {
			return false
		}

		for (let candidate of list) {
			if (candidate.cancel === cancel) {
				return true
			}
			if (!held && candidate.$ready(distance)) {
				return false
			}
		}

		return false
	}

	/** @internal Returns whether approval left the original dragger registered. */
	$isPending(id: number, candidate: Candidate): boolean {
		let state = this.pointers.get(id)
		return Array.isArray(state) && state.includes(candidate)
	}

	/** Claims a contact and dismisses pending alternatives. */
	acquire(id: number, cancel: () => void): boolean {
		let pending = this.pointers.get(id)
		if (typeof pending === 'function') {
			return false
		}

		// Install the owner before cancellation can release native capture.
		this.pointers.set(id, cancel)
		if (pending) {
			for (let candidate of pending) {
				if (candidate.cancel !== cancel) {
					candidate.cancel()
				}
			}
		}

		return true
	}

	/** Releases a candidate or owner and returns whether the pointer still needs capture. */
	release(id: number, cancel: () => void): boolean {
		let state = this.pointers.get(id)

		if (Array.isArray(state)) {
			let index = state.findIndex(item => item.cancel === cancel)
			if (index >= 0) {
				state.splice(index, 1)
			}

			if (state.length) {
				return true
			}
		}
		else if (state !== cancel) {
			return !!state
		}

		this.pointers.delete(id)
		
		return false
	}

	/** @internal Keeps native capture until the last candidate leaves. */
	$busy(id: number): boolean {
		return this.pointers.has(id)
	}

	/** Cancels all gestures and temporary tracking tools. */
	cancel() {
		this.tracker?.()

		// Cancellation callbacks release themselves from the view.
		for (let state of [...this.pointers.values()]) {
			if (typeof state === 'function') {
				state()
			}
			else {
				for (let candidate of [...state]) {
					candidate.cancel()
				}
			}
		}
	}
}
