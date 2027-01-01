import type {Box} from 'ff-kit'
import {PaintSceneUpdater} from './scene-updater'
import {Connectable, Disposable, Part, getComponentSlotParameter, PartCallbackParameterMask, runTracked, getIncrementalId, IN_DEV, Observed, promisify, untrack, Updatable, UpdateQueue, watchComponentUpdate} from 'lupos'
import type {PaintProjectionSource} from '../template/projection'
import {PaintRenderResult, PaintTemplateSlot} from '../template/template-slot'
import {type IntrinsicSizes, LayoutAxis, LayoutConstraints} from './layout-types'
import type {PaintElement} from './nodes/element'
import {PaintGroup} from './nodes/group'
import {PaintNodeType} from './nodes/node'


export type {PaintRenderResult} from '../template/template-slot'


/** Events scoped to lifecycle of a component. */
export interface PaintComponentEvents {

	/** Fired after `onConnected()` returns if the component is still connected. */
	connected: () => void

	/** The most recent result has been applied to the child list. */
	updated: () => void

	/** Fired after `connected` becomes `false`, before the child parts disconnect. */
	'will-disconnect': () => void
}


/** Represents the component's lifecycle flags. Flags shared with `lupos.html` use the same bits. */
const enum ComponentStateMask {
	Created = 1 << 1,
	ReadyAlready = 1 << 2,
	Connected = 1 << 3,

	/** Whether the next successful render must retry layout. */
	UpdateFailed = 1 << 6,

	/**
	 * Whether connection hooks are running.
	 * A hook can remove and remount the component synchronously.
	 */
	Connecting = 1 << 7,
}


/** Reactive group whose render result is synchronized before the scene measures its elements. */
export class PaintComponent<E = {}> extends PaintGroup<E & PaintComponentEvents>
	implements Observed, Connectable, Updatable, Part, Disposable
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
	private get sizingChild(): PaintElement | null {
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
	protected override measure(): Box | null {
		let root = this.sizingChild
		return root ? root.measuredBox?.clone() ?? null : super.measure()
	}

	/** Share the root's natural limits. */
	protected override measureIntrinsic(): IntrinsicSizes {
		return this.sizingChild?.intrinsicSizes ?? super.measureIntrinsic()
	}

	/** Ask the root to reflow before assigning positions. */
	protected override measureConstrained(constraints: LayoutConstraints): Box | null {
		let root = this.sizingChild
		return root ? root.measureFor(constraints)?.clone() ?? null : super.measureConstrained(constraints)
	}

	/** Forward allocation after reconciliation has selected the current root. */
	protected override arrange() {
		this.sizingChild?.$setLayoutSize(this.allocatedWidth, this.allocatedHeight)
	}

	/** Keep overlays in local bounds while exposing the delegated footprint. */
	override get layoutBox(): Readonly<Box> | null {
		return this.sizingChild?.layoutBox ?? super.layoutBox
	}

	/** Stable identity for the Lupos update queue, controls update order. */
	readonly iid: number = getIncrementalId()

	/** Creation, current connection and update states. */
	protected $stateMask: ComponentStateMask | 0 = 0

	/** Lazily allocated for components to patch render result to child contents. */
	protected $contentSlot: PaintTemplateSlot | null = null

	/** @internal The source of the content supplied to this component's outlets. */
	$projection: PaintProjectionSource | null = null

	/**
	 * The flags for the next content slot connection, or `undefined` if none is pending.
	 * A value of `0` is valid.
	 */
	private contentSlotParam?: PartCallbackParameterMask | 0

	/**
	 * The pending leave for the current disconnection.
	 * Reconnecting invalidates it.
	 * @untracked
	 */
	declare private pendingDisconnect?: Promise<void>

	/** @internal Test the render has overwritten and can render any content. */
	get $willRenderAnyContent(): boolean {
		return this.render !== PaintComponent.prototype.render
	}

	/** Whether the component can receive updates. This property is untracked. */
	get connected(): boolean {
		return (this.$stateMask & ComponentStateMask.Connected) > 0
	}

	/** Whether a leave is pending for the current disconnection. This property is untracked. */
	get disconnecting(): boolean {
		return !!this.pendingDisconnect
	}

	/**
	 * Called after the template assigns inputs and references.
	 * Child parts connect in `handleUpdated()` after rendering.
	 */
	afterConnectCallback(this: PaintComponent, param: PartCallbackParameterMask | 0) {
		if (this.connected) {
			return
		}

		if (this.pendingDisconnect) {
			this.pendingDisconnect = undefined
		}

		this.$stateMask |= ComponentStateMask.Connected | ComponentStateMask.Connecting
		this.contentSlotParam = getComponentSlotParameter(param, false)

		if ((this.$stateMask & ComponentStateMask.Created) === 0) {
			this.$stateMask |= ComponentStateMask.Created
			this.onCreated()
		}

		if (this.$stateMask & ComponentStateMask.Connecting) {
			UpdateQueue.enqueue(this)
			this.onConnected()
		}

		if (this.$stateMask & ComponentStateMask.Connecting) {
			this.$stateMask &= ~ComponentStateMask.Connecting
			this.fire('connected')
		}
	}

	/**
	 * Called before disconnection.
	 * Stops tracking and notifies observers before disconnecting rendered content.
	 */
	beforeDisconnectCallback(this: PaintComponent, param: PartCallbackParameterMask | 0): Promise<void> | void {
		if (this.connected) {
			this.$stateMask &= ~(ComponentStateMask.Connected | ComponentStateMask.Connecting)
			this.contentSlotParam = undefined
			untrack(this)
			this.onWillDisconnect()
			this.fire('will-disconnect')
		}
		else if (!this.disconnecting) {
			return
		}

		let promise = this.$contentSlot?.beforeDisconnectCallback(getComponentSlotParameter(param, false))
		if (promise) {

			// Capture the promise only on the asynchronous path.
			let pending = promise
			this.pendingDisconnect = pending

			let finish = () => {
				if (this.pendingDisconnect === pending) {
					this.pendingDisconnect = undefined
				}
			}

			pending.then(finish, finish)
			return pending
		}
		else if (this.pendingDisconnect) {
			this.pendingDisconnect = undefined
		}
	}

	/**
	 * Called when the owning template disposes its parts after disconnection.
	 * The default implementation leaves the component available for reuse.
	 */
	dispose() {}

	/**
	 * Schedules at most one pending update for a connected component.
	 * Updates run in creation order.
	 */
	willUpdate() {
		if (this.connected) {
			UpdateQueue.enqueue(this)
		}
	}

	/** Lupos may dequeue a component after its subtree was removed. */
	update(this: PaintComponent) {
		if (!this.connected) {
			return
		}

		try {
			if (IN_DEV) {
				UpdateQueue.$checkUpdateLoop(this)
			}

			this.updateRendering()

			if (this.connected) {
				this.handleUpdated()
			}
		}
		catch (error) {
			this.$stateMask |= ComponentStateMask.UpdateFailed
			PaintSceneUpdater.reportError(this, error)
		}
	}

	/** Connects child parts before firing `updated` and calling `onReady()` for the first time. */
	protected handleUpdated(this: PaintComponent) {
		let contentSlotParam = this.contentSlotParam
		if (contentSlotParam !== undefined) {
			this.contentSlotParam = undefined
			this.$contentSlot?.afterConnectCallback(contentSlotParam)

			// A child can remove this component from its connection callback.
			if (!this.connected) {
				return
			}
		}

		this.onUpdated()
		if (!this.connected) {
			return
		}

		this.fire('updated')

		if ((this.$stateMask & ComponentStateMask.ReadyAlready) === 0 && this.connected) {
			this.$stateMask |= ComponentStateMask.ReadyAlready
			this.onReady()
		}

		// A retry can return the same nodes while the previous layout is still pending.
		if ((this.$stateMask & ComponentStateMask.UpdateFailed) && this.connected) {
			this.$stateMask &= ~ComponentStateMask.UpdateFailed
			this.invalidateLayout()
		}
	}

	/** Track only render inputs. Child reconciliation runs outside the tracker. */
	protected updateRendering(this: PaintComponent) {
		let result = runTracked(this, () => this.render())

		if (result !== undefined || this.$projection) {
			if (!this.$contentSlot) {
				this.$contentSlot = this.initContentSlot()

				// A new slot inserts its roots directly even when an ancestor connected the host.
				this.contentSlotParam = PartCallbackParameterMask.AsDirectNode
					| ((this.contentSlotParam ?? 0) & PartCallbackParameterMask.MoveImmediately)
			}

			if (result === undefined) {
				this.$contentSlot.project(this, null)
			}
			else {
				this.$contentSlot.update(result)
			}
		}
	}

	/**
	 * Return paint content, null to clear it, or undefined to manage children manually.
	 * Keep the component attached to the same scene while rendering.
	 */
	protected render(): PaintRenderResult | void {}

	/** Create the content slot lazily so manually managed children remain untouched. */
	protected initContentSlot(): PaintTemplateSlot {
		return new PaintTemplateSlot(this)
	}

	/** Initialize once after inputs are assigned and before the first render. */
	onCreated() {}

	/** Called after reconciliation, before measurement. */
	protected onUpdated() {}

	/** Called once after the first successful update, before descendant layout settles. */
	protected onReady() {}

	/**
	 * Called each time the component connects.
	 * Use this hook to start watchers and acquire resources.
	 */
	onConnected() {}

	/** Called before child parts disconnect. Use this hook to release external subscriptions. */
	onWillDisconnect() {}

	/** Runs the callback after this turn's update unless the component disconnects first. */
	whenUpdated(this: PaintComponent, callback: () => void) {
		watchComponentUpdate(this, callback)
	}

	/** Runs the callback once when the component next connects. */
	whenConnected(this: PaintComponent, callback: () => void) {
		this.once('connected', callback)
	}

	/** Runs the callback once before the component next disconnects. */
	whenWillDisconnect(this: PaintComponent, callback: () => void) {
		this.once('will-disconnect', callback)
	}

	/**
	 * Returns a promise that resolves after this turn's update.
	 * It stays pending if the component disconnects first.
	 */
	untilUpdated() {
		return promisify(this.whenUpdated, this)
	}

	/** Wait for the next connection. */
	untilConnected() {
		return promisify(this.whenConnected, this)
	}

	/** Wait for the next disconnection to begin. */
	untilWillDisconnect() {
		return promisify(this.whenWillDisconnect, this)
	}

	/** Whether this component's template currently supplies any content. */
	hasContentRendered(): boolean {
		return this.$contentSlot?.hasContent() ?? false
	}
}
