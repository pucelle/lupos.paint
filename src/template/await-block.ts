import {getIncrementalId, Updatable, UpdateQueue} from 'lupos'
import {PaintRangeMarker} from './slot-range'
import type {PaintTemplateResult} from './template'
import {PaintResolvedContent, PaintTemplateSlot} from './template-slot'


/** A promise owns a movable range, including when used inside a list or a root fragment. */
export class PaintAwaitBlock extends PaintRangeMarker implements Updatable {

	/** Apply settled content after older parent components have updated. */
	readonly iid = getIncrementalId()

	/** Identity used to retain the existing request across renders. */
	readonly promise: Promise<PaintResolvedContent>

	/** Pending and resolved content use the same physical range. */
	private slot = new PaintTemplateSlot(null, this)

	/** Settled data is applied by the normal Lupos queue. */
	private result?: {value: PaintResolvedContent} | {error: unknown}

	/** A superseded promise must release its range even if it never settles. */
	private request: {target?: PaintAwaitBlock} = {target: this}

	/** Stop tracking a disconnected or superseded request without waiting for its source. */
	private cancel?: () => void

	constructor(promise: Promise<PaintResolvedContent>) {
		super()
		this.promise = promise

		let request = this.request
		Promise.resolve(promise).then(
			value => request.target?.settle({value}),
			error => request.target?.settle({error})
		)
	}

	/** Refresh pending inputs without restarting an unchanged promise. */
	pending(template: PaintTemplateResult | null) {
		if (!this.result && template) {
			this.slot.update(template)
		}
	}

	/** Reconnect a cached range even if the source settled while detached. */
	protected override onAttach() {
		if (!this.request.target) {
			return
		}

		if (this.result) {
			this.willUpdate()
		}
		else {
			let waiting = Promise.withResolvers<void>()
			this.cancel = waiting.resolve
			UpdateQueue.trackAsyncUpdate(waiting.promise)
		}
	}

	/** A detached branch cannot delay an active render. */
	protected override onDetach() {
		this.cancel?.()
		this.cancel = undefined
	}

	/** Never mutate a scene from a promise callback. */
	private settle(result: NonNullable<PaintAwaitBlock['result']>) {
		this.result = result
		this.willUpdate()
		this.cancel?.()
		this.cancel = undefined
	}

	/** The queue checks membership again after any parent replacements. */
	willUpdate() {
		if (this.connected && !this.disconnecting) {
			UpdateQueue.enqueue(this)
		}
	}

	/** Use the same failure channel as a component or loop. */
	update() {
		let scene = this.scene
		if (!scene || !this.result) {
			return
		}

		try {
			if ('error' in this.result) {
				this.slot.clear()
				throw this.result.error
			}

			this.slot.update(this.result.value)
		}
		catch (error) {
			scene.updater.componentFailed(error)
		}
	}

	/** Release pending bindings when the containing template discards the range. */
	dispose() {
		this.request.target = undefined
		this.result = undefined
		this.cancel?.()
		this.cancel = undefined
		this.slot.dispose()
	}
}
