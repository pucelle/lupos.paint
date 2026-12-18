import {AwaitBlock, getIncrementalId, Updatable, UpdateQueue} from 'lupos'
import {PaintRangeMarker} from '../template/slot-range'
import type {PaintCompiledTemplateResult} from '../template/template-result-compiled'
import {PaintPrimitiveRenderResult, PaintTemplateSlot} from '../template/template-slot'


/** A promise owns a movable range, including when used inside a list or a root fragment. */
export class PaintAwaitBlock extends PaintRangeMarker implements Updatable {

	/** Apply settled content after older parent components have updated. */
	readonly iid = getIncrementalId()

	/** Identity used to retain the existing request across renders. */
	private source?: Promise<PaintPrimitiveRenderResult>

	/** Pending and resolved content use the same physical range. */
	private slot = new PaintTemplateSlot(null, this)

	/** Settled data is applied by the normal Lupos queue. */
	private result?: {value: PaintPrimitiveRenderResult} | {error: unknown}

	/** Suppress superseded requests and detach from async scopes while cached. */
	private request = new AwaitBlock<PaintPrimitiveRenderResult>(
		value => this.settle({value}),
		error => this.settle({error})
	)

	constructor(promise?: Promise<PaintPrimitiveRenderResult>) {
		super()
		if (promise) {
			this.update(promise)
		}
	}

	/** Identity for promises embedded in ordinary content lists. */
	get promise() {
		return this.source
	}

	/** Refresh pending inputs without restarting an unchanged promise. */
	pending(template: PaintCompiledTemplateResult | null) {
		if (!this.result && template) {
			this.slot.update(template)
		}
	}

	/** Reconnect a cached range even if the source settled while detached. */
	protected override onAttach() {
		if (this.result) {
			this.willUpdate()
		}
		else {
			this.request.connect()
		}
	}

	/** A detached branch cannot delay an active render. */
	protected override onDetach() {
		this.request.disconnect()
	}

	/** Never mutate a scene from a promise callback. */
	private settle(result: NonNullable<PaintAwaitBlock['result']>) {
		this.result = result
		this.willUpdate()
	}

	/** The queue checks membership again after any parent replacements. */
	willUpdate() {
		if (this.connected && !this.$disconnecting) {
			UpdateQueue.enqueue(this)
		}
	}

	/** Accept compiled inputs or commit a queued settlement after earlier component updates. */
	update(promise?: Promise<PaintPrimitiveRenderResult>, pending: PaintCompiledTemplateResult | null = null) {
		if (promise) {
			if (this.request.update(promise)) {
				this.source = promise
				this.result = undefined
				if (!pending) {
					this.slot.clear()
				}
				if (this.connected) {
					this.request.connect()
				}
			}

			this.pending(pending)
			return
		}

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
			scene.$updater.componentFailed(error)
		}
	}

	/** Release pending bindings when the containing template discards the range. */
	dispose() {
		this.request.dispose()
		this.source = undefined
		this.result = undefined
		this.slot.dispose()
	}
}
