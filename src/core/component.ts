import {beginTrack, Connectable, endTrack, getIncrementalId, Observed, promisify, untrack, Updatable, UpdateQueue} from 'lupos'
import type {PaintProjection} from '../template/projection'
import {PaintContent, PaintTemplateSlot} from '../template/template-slot'
import {LayoutAxis, LayoutConstraints} from './layout-types'
import type {PaintElement} from './nodes/element'
import {PaintGroup} from './nodes/group'
import {PaintNodeType} from './nodes/node'
import {MAX_UPDATE_PASSES} from './scene-updater'


/** Undefined preserves manually managed children, including layout content. */
export type PaintRenderResult = PaintContent | void

/** Events scoped to lifecycle of a component. */
export interface PaintComponentEvents {

	/** Fired after connected to a scene and observers connected. */
	connected: () => void

	/** The most recent result has been applied to the child list. */
	updated: () => void

	/** Fired before event listeners are released. */
	'will-disconnect': () => void
}


/** Track lifecycle milestones and retries across update passes. */
const enum ComponentState {
	Created = 1 << 0,
	Ready = 1 << 1,
	Failed = 1 << 2,
}


/** Reactive group whose render result is synchronized before the scene measures its elements. */
export class PaintComponent<E = {}> extends PaintGroup<E & PaintComponentEvents>
	implements Observed, Connectable, Updatable
{

	/** Distinguish reactive components from plain groups. */
	override get nodeType(): PaintNodeType.Component {
		return PaintNodeType.Component
	}

	/** Opt in to sizing through one direct child. Other children can provide overlays. */
	protected get layoutRoot(): PaintElement | null {
		return null
	}

	/** Reject delegation outside the direct child list, including cycles. */
	private get sizingChild() {
		let root = this.layoutRoot
		if (root && root.parent !== this) {
			throw new Error('A component layout root must be a direct child.')
		}

		return root
	}

	/** Accept dimensions supported by the delegated layout. */
	override get layoutAxes(): LayoutAxis {
		return this.sizingChild?.layoutAxes ?? LayoutAxis.None
	}

	/** Exclude overlays from the parent's preferred size. */
	protected override measure() {
		let root = this.sizingChild
		return root ? root.measuredBox?.clone() ?? null : super.measure()
	}

	/** Share the root's natural limits. */
	protected override measureIntrinsic() {
		return this.sizingChild?.intrinsicSizes ?? super.measureIntrinsic()
	}

	/** Ask the root to reflow before assigning positions. */
	protected override measureConstrained(constraints: LayoutConstraints) {
		let root = this.sizingChild
		return root ? root.measureFor(constraints)?.clone() ?? null : super.measureConstrained(constraints)
	}

	/** Forward allocation after reconciliation has selected the current root. */
	protected override arrange() {
		this.sizingChild?.$setLayoutSize(this.allocatedWidth, this.allocatedHeight)
	}

	/** Keep overlays in local bounds while exposing the delegated footprint. */
	override get layoutBox() {
		return this.sizingChild?.layoutBox ?? super.layoutBox
	}

	/** Stable identity for the Lupos update queue. */
	readonly iid = getIncrementalId()

	/** @internal Supplied children have their caller's context and a single physical outlet. */
	$projection: PaintProjection | null = null

	/** @internal Dynamic layout tags can receive their children before connection. */
	get $rendersContent() {
		return this.render !== PaintComponent.prototype.render
	}

	/** Lazily allocated only for components that supply a render result. */
	private contentSlot: PaintTemplateSlot | null = null

	/** Lifecycle state independent of the current scene connection. */
	private lifecycleState = 0

	/** Bound synchronous feedback before the Lupos queue can drain. */
	private updatePasses = 0

	/** Queue the first update before connection hooks can wait for it. */
	protected override onAttach(this: PaintComponent) {
		super.onAttach()

		if (!(this.lifecycleState & ComponentState.Created)) {
			this.lifecycleState |= ComponentState.Created
			this.onCreated()
		}

		if (this.connected) {
			this.willUpdate()
			this.onConnected()
			this.fire('connected')
		}
	}

	/** Stop dependency notifications while the old scene is still accessible. */
	protected override onDetach(this: PaintComponent) {
		untrack(this)
		this.onWillDisconnect()
		this.fire('will-disconnect')
		super.onDetach()
	}

	/** Share Lupos's deduplication and creation ordering with HTML components. */
	willUpdate() {
		if (this.connected && !this.disconnecting) {
			UpdateQueue.enqueue(this)
		}
	}

	/** Lupos may dequeue a component after its subtree was removed. */
	update(this: PaintComponent) {
		let scene = this.scene
		if (!scene) {
			return
		}

		try {
			if (++this.updatePasses === 1) {
				UpdateQueue.whenComplete(() => {
					this.updatePasses = 0
				})
			}
			else if (this.updatePasses > MAX_UPDATE_PASSES) {
				throw new Error('Paint component updates did not settle. Check render dependencies.')
			}

			this.updateRendering()

			if (this.scene === scene) {
				this.handleUpdated()

				// A retry can return the same nodes while the previous layout is still pending.
				if (this.lifecycleState & ComponentState.Failed) {
					this.lifecycleState &= ~ComponentState.Failed
					this.invalidateLayout()
				}
			}
		}
		catch (error) {
			this.lifecycleState |= ComponentState.Failed
			scene.updater.componentFailed(error)
		}
	}

	/** Track only render inputs. Child reconciliation runs outside the tracker. */
	protected updateRendering(this: PaintComponent) {
		let scene = this.scene
		let result: PaintRenderResult
		let failed = true
		let tracker = beginTrack(this)

		try {
			result = this.render()
			failed = false
		}
		finally {
			if (!failed && tracker.dependencies.keyCount() === 0) {
				untrack(this)
			}

			endTrack(failed || this.scene !== scene)
		}

		if (this.scene === scene) {
			if (result === undefined && this.$projection) {
				result = this.$projection.resolve()
			}

			if (result !== undefined) {
				this.contentSlot ??= new PaintTemplateSlot(this)
				this.contentSlot.update(result)
			}
		}
	}

	/** Complete this component's update before layout and renderer presentation. */
	protected handleUpdated(this: PaintComponent) {
		this.onUpdated()
		this.fire('updated')

		if (!(this.lifecycleState & ComponentState.Ready)) {
			this.lifecycleState |= ComponentState.Ready
			this.onReady()
		}
	}

	/** Return paint content, null to clear it, or undefined to manage children manually. */
	protected render(): PaintRenderResult {}

	/** Initialize once after inputs are assigned and before the first render. */
	onCreated() {}

	/** Connect watchers and resources each time the component joins a scene. */
	onConnected() {}

	/** Called after reconciliation, before measurement. */
	protected onUpdated() {}

	/** Called once after the first successful update, before descendant layout settles. */
	protected onReady() {}

	/** Release external subscriptions before leaving the scene. */
	onWillDisconnect() {}

	/** Wait for a pending update, allowing observed inputs to enqueue one this turn. */
	whenUpdated(this: PaintComponent, callback: () => void) {
		if (UpdateQueue.hasEnqueued(this)) {
			this.once('updated', callback)
		}
		else {
			queueMicrotask(() => {
				if (UpdateQueue.hasEnqueued(this)) {
					this.once('updated', callback)
				}
				else {
					callback()
				}
			})
		}
	}

	/** Run once on the next scene connection. */
	whenConnected(this: PaintComponent, callback: () => void) {
		this.once('connected', callback)
	}

	/** Run once before the next scene disconnection. */
	whenWillDisconnect(this: PaintComponent, callback: () => void) {
		this.once('will-disconnect', callback)
	}

	/** Wait for component content. Use scene.untilRendered() for settled geometry. */
	untilUpdated(): Promise<void> {
		return promisify(this.whenUpdated, this)
	}

	/** Wait for the next connection. */
	untilConnected(): Promise<void> {
		return promisify(this.whenConnected, this)
	}

	/** Wait for the next disconnection to begin. */
	untilWillDisconnect(): Promise<void> {
		return promisify(this.whenWillDisconnect, this)
	}
}
