import {Connectable, getComponentSlotParameter, PartCallbackParameterMask, runTracked, getIncrementalId, IN_DEV, Observed, promisify, untrack, Updatable, UpdateQueue, watchComponentUpdate} from 'lupos'
import type {PaintProjection} from '../template/projection'
import {PaintRenderResult, PaintTemplateSlot} from '../template/template-slot'
import {LayoutAxis, LayoutConstraints} from './layout-types'
import type {PaintElement} from './nodes/element'
import {PaintGroup} from './nodes/group'
import {PaintNodeType} from './nodes/node'


export type {PaintRenderResult} from '../template/template-slot'


/** Events scoped to lifecycle of a component. */
export interface PaintComponentEvents {

	/** Fired after connected to a scene and observers connected. */
	connected: () => void

	/** The most recent result has been applied to the child list. */
	updated: () => void

	/** Fired before the component leaves its scene. */
	'will-disconnect': () => void
}


/** Track lifecycle milestones and retries across update passes. */
const enum ComponentState {
	Created = 1 << 0,
	Ready = 1 << 1,
	Failed = 1 << 2,
	Connecting = 1 << 3,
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
	protected $contentSlot: PaintTemplateSlot | null = null

	/** Creation, current connection and update milestones. */
	private lifecycleState = 0

	/** Queue the first update before connection hooks can wait for it. */
	protected override onAttach(this: PaintComponent, direct = true) {
		// A nested detach or remount takes ownership of the pending connection.
		this.lifecycleState |= ComponentState.Connecting
		super.onAttach(direct)

		if (!(this.lifecycleState & ComponentState.Connecting)) {
			return
		}

		if (!(this.lifecycleState & ComponentState.Created)) {
			this.lifecycleState |= ComponentState.Created
			this.onCreated()
		}

		if (this.lifecycleState & ComponentState.Connecting) {
			this.willUpdate()
			this.onConnected()
		}

		if (this.lifecycleState & ComponentState.Connecting) {
			this.lifecycleState &= ~ComponentState.Connecting
			this.fire('connected')
			
			if (this.connected) {
				let param = direct ? PartCallbackParameterMask.AsDirectNode : 0
				this.$contentSlot?.afterConnectCallback(getComponentSlotParameter(param, false))
			}
		}
	}

	/** Stop dependency notifications while the old scene is still accessible. */
	protected override onDetach(this: PaintComponent) {
		this.lifecycleState &= ~ComponentState.Connecting
		untrack(this)
		this.onWillDisconnect()
		this.fire('will-disconnect')
		this.$contentSlot?.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
		super.onDetach()
	}

	/** Share Lupos's deduplication and creation ordering with HTML components. */
	willUpdate() {
		if (this.connected && !this.$disconnecting) {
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
			if (IN_DEV) {
				UpdateQueue.$checkUpdateLoop(this)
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
			scene.$updater.componentFailed(error)
		}
	}

	/** Track only render inputs. Child reconciliation runs outside the tracker. */
	protected updateRendering(this: PaintComponent) {
		let result = runTracked(this, () => this.render())

		if (result === undefined && this.$projection) {
			result = this.$projection.resolve()
		}

		if (result !== undefined) {
			this.$contentSlot ??= this.initContentSlot()
			this.$contentSlot.update(result)
			if (this.connected) {
				this.$contentSlot.afterConnectCallback(PartCallbackParameterMask.AsDirectNode)
			}
		}
	}

	/** Create the content slot lazily so manually managed children remain untouched. */
	protected initContentSlot() {
		return new PaintTemplateSlot(this)
	}

	/** Whether this component's template currently supplies any content. */
	hasContentRendered() {
		return this.$contentSlot?.hasContent() ?? false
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

	/**
	 * Return paint content, null to clear it, or undefined to manage children manually.
	 * Keep the component attached to the same scene while rendering.
	 */
	protected render(): PaintRenderResult | void {}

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

	/** Wait for this turn's update unless the component disconnects first. */
	whenUpdated(this: PaintComponent, callback: () => void) {
		watchComponentUpdate(this, callback)
	}

	/** Run once on the next scene connection. */
	whenConnected(this: PaintComponent, callback: () => void) {
		this.once('connected', callback)
	}

	/** Run once before the next scene disconnection. */
	whenWillDisconnect(this: PaintComponent, callback: () => void) {
		this.once('will-disconnect', callback)
	}

	/** Wait for content in this connection. Disconnecting before the update leaves the promise pending. */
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
