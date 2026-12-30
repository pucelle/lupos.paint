import {WeakSetMap} from 'ff-kit'
import type {PaintElement, PaintResource} from '../../core'


/** Represents the operations a rendering target provides to manage native resources. */
interface ResourceHooks {

	/** Refreshes a resource before ownership changes, even if the consumer retains it. */
	ensure?(resource: PaintResource): void

	/** Registers a new consumer of the resource. */
	acquire(resource: PaintResource): void

	/** Releases one consumer's reference to the resource. */
	release(resource: PaintResource): void
}


/** Represents the distinct resources used by each consumer. A shared fill and stroke count once. */
export class ResourceReferences<T extends object> {

	/** The resources recorded for each consumer before its properties change. */
	private snapshots = new WeakSetMap<T, PaintResource>()

	/** The target's operations for caching and releasing native resources. */
	private hooks: ResourceHooks

	constructor(hooks: ResourceHooks) {
		this.hooks = hooks
	}

	/** Pass null when removing a consumer or culling a native element. */
	update(owner: T, resources: PaintElement['$resources']) {
		let previous = this.snapshots.get(owner)
		let next = resources?.size ? new Set(resources.values()) : undefined

		if (next && this.hooks.ensure) {
			for (let resource of next) {
				this.hooks.ensure(resource)
			}
		}

		if (previous) {
			for (let resource of previous) {
				if (!next?.has(resource)) {
					this.hooks.release(resource)
				}
			}
		}

		if (next) {
			for (let resource of next) {
				if (!previous?.has(resource)) {
					this.hooks.acquire(resource)
				}
			}
			this.snapshots.set(owner, next)
		}
		else if (previous) {
			this.snapshots.deleteOf(owner)
		}
	}

	/** Clears the recorded references when the renderer resets its native caches. */
	clear() {
		this.snapshots.clear()
	}
}
