import {EventFirer} from 'lupos'
import {Matrix} from 'ff-kit'
import {PaintGroup, type PaintElement} from '../../core'
import type {PaintPointerEvent, PaintTouchEvent} from '../../events'
import type {PaintView} from '../view'
import {PaintOverlay} from '../view-overlay'
import {VIEWS} from '../view-registry'
import {EdgeScroll} from './edge-scroll'
import {ViewDragStartEvent, type DragEvents, type DragFollowingOptions, type ViewDragEvent, type ViewDraggerOptions} from './types'


/** Used by element dragging, camera panning, rectangle selection and resizing. */
export class ViewDragger extends EventFirer<DragEvents> {

	/** The element that receives presses for this dragger. */
	readonly target: PaintElement

	/** The current gesture and scrolling settings. */
	options: ViewDraggerOptions

	/** The function that detaches the drag source listeners. */
	private releaseTarget: () => void

	/** The original press while a drag is pending or active. */
	private startEvent?: PaintPointerEvent

	/** The most recent sample of an active drag. */
	private lastEvent?: ViewDragEvent

	/** The view associated with the captured renderer, if any. */
	private view?: PaintView

	/** The controller that scrolls the view during a drag. */
	private edgeScroll = new EdgeScroll()

	/** The temporary group that moves the preview without altering its own transform. */
	private preview?: PaintGroup

	/** Whether the preview follows view pixels instead of scene coordinates. */
	private previewInView = false

	/** Registers pointer listeners on the drag source. */
	constructor(target: PaintElement, options: ViewDraggerOptions = {}) {
		super()
		this.target = target
		this.options = options

		this.releaseTarget = target.onMany({
			pointerdown: this.down,
			pointermove: this.move,
			pointerup: this.up,
			pointercancel: this.lost,
		}, this)
	}

	/** Whether this dragger has claimed the pointer and started a drag. */
	get dragging(): boolean {
		return !!this.lastEvent
	}

	/** Acquire in bubbling order, retaining the original click target until movement. */
	private down(event: PaintPointerEvent) {
		if (!this.canStart(event)) {
			return
		}

		let view = VIEWS.get(event.renderer)
		if (view && !view.interactions.$register(event.pointerId, this)) {
			return
		}

		this.startTracking(view, event)
	}

	/**
	 * Returns whether the drag can start.
	 * Checks the view and event state before consulting the application.
	 */
	private canStart(event: PaintPointerEvent): boolean {
		let view = this.options.view
		if (this.startEvent || event.defaultPrevented || view && view.renderer !== event.renderer) {
			return false
		}

		return this.options.canStart?.(event) ?? event.button === 0
	}

	/** @internal The precedence of this dragger among ready gestures. */
	get $priority(): number {
		return this.options.$priority ?? 2
	}

	/** @internal Returns whether movement alone can start this drag. */
	$ready(distance: number): boolean {
		return !this.waitingForHold && distance >= (this.options.threshold ?? 3)
	}

	/** Tracks the original pointer target until release or cancellation. */
	private startTracking(view: PaintView | undefined, event: PaintPointerEvent) {
		view?.input.focus()
		this.view = view
		this.startEvent = event

		if (this.waitingForHold) {
			this.target.on('hold:start', this.hold, this)
		}

		event.renderer.on('lostpointercapture', this.lost, this)

		try {
			event.renderer.setPointerCapture(event.pointerId, event.target)
		}
		catch (error) {
			this.cancel()
			throw error
		}

		if (this.startEvent && this.options.threshold === 0 && !this.waitingForHold) {
			this.begin(event)
		}
	}

	/** Pending hold gestures only apply to touch. */
	private get waitingForHold(): boolean {
		return this.startEvent?.pointerType === 'touch' && !!this.options.holdToStart
	}

	/** Reuse the logical gesture recognizer. */
	private hold(event: PaintTouchEvent) {
		let start = this.startEvent
		if (start && !this.lastEvent && this.waitingForHold
			&& event.renderer === start.renderer
			&& event.target === start.target
		) {
			this.begin(start, 0, true)
		}
	}

	/** Ignore simultaneous inputs on other renderers. */
	private matches(event: PaintPointerEvent): boolean {
		return this.startEvent?.renderer === event.renderer && this.startEvent.pointerId === event.pointerId
	}

	/** Claim once the movement exceeds the configured threshold. */
	private move(event: PaintPointerEvent) {
		if (!this.matches(event)) {
			return
		}

		if (!this.lastEvent) {
			let start = this.startEvent!
			let distance = event.clientPoint.distanceTo(start.clientPoint)
			if (!this.$ready(distance)) {
				return
			}

			this.begin(start, distance)

			// A veto or a competing gesture can leave this dragger without a sample.
			if (!this.lastEvent) {
				return
			}
		}

		this.update(event)

		if (this.view && this.lastEvent) {
			this.edgeScroll.update(this.view, this.lastEvent.viewPoint, this.options, this.onEdgeScroll)
		}
	}

	/** Requests approval before taking ownership so a veto leaves other tools eligible. */
	private begin(event: PaintPointerEvent, distance = 0, held = false) {
		let interactions = this.view?.interactions
		if (interactions && !interactions.$canClaim(event.pointerId, this.cancel, distance, held)) {
			return
		}

		if (this.hasListenerType('will-start')) {
			let request = new ViewDragStartEvent(event, held)
			this.fire('will-start', request)

			// Approval can cancel this gesture, withdraw it or start another contact.
			if (this.startEvent !== event) {
				return
			}
			if (request.defaultPrevented || interactions && !interactions.$isPending(event.pointerId, this)) {
				this.cancel()
				return
			}
		}

		if (interactions && !interactions.acquire(event.pointerId, this.cancel)) {
			this.cancel()
			return
		}

		event.renderer.$suppressClick(event.pointerId)
		this.lastEvent = this.sample(event, held)
		this.fire('started', this.lastEvent)
	}

	/** Returns a snapshot in the main view, even when an overlay owns capture. */
	private sample(event: PaintPointerEvent, fromHold = this.lastEvent?.fromHold ?? false): ViewDragEvent {
		let start = this.startEvent!
		let renderer = this.view?.renderer ?? event.renderer
		let viewPoint = event.viewPoint.clone()
		let scenePoint = renderer.viewport.viewToScene(viewPoint)

		// The first sample is always the original press. Keep its two positions independent.
		let startScenePoint = this.lastEvent?.startScenePoint ?? scenePoint.clone()

		return {
			pointerType: event.pointerType,
			fromHold,
			getHitTarget: () => renderer.hitTest(viewPoint),
			renderer: event.renderer,
			pointerId: event.pointerId,
			target: start.target,
			startViewPoint: start.viewPoint.clone(),
			startScenePoint,
			viewPoint,
			scenePoint,
			viewOffset: viewPoint.sub(start.viewPoint),
			sceneOffset: scenePoint.sub(startScenePoint),
			viewDelta: viewPoint.sub(this.lastEvent?.viewPoint ?? start.viewPoint),
			sceneDelta: scenePoint.sub(this.lastEvent?.scenePoint ?? startScenePoint),
			originalEvent: event,
		}
	}

	/** Deliver only changed positions. */
	private update(event: PaintPointerEvent) {
		let sample = this.sample(event)
		if (!sample.viewDelta.isZero() || !sample.sceneDelta.isZero()) {
			this.lastEvent = sample
			this.positionPreview(sample)
			this.fire('moved', sample)
		}
	}

	/** Mount a detached preview without altering its authored transform. */
	setFollowingElement(element: PaintElement | null, options: DragFollowingOptions = {}) {
		PaintOverlay.$removePreview(this.preview)
		this.preview = undefined

		if (!element) {
			return
		}

		if (!this.view || !this.lastEvent || element.parent || element.scene) {
			throw new Error('A detached preview requires an active drag in a PaintView')
		}

		let coordinates = options.coordinates ?? 'scene'
		this.previewInView = coordinates === 'view'

		let wrapper = this.preview = this.view.overlay.createLayer(coordinates)
		wrapper.opacity = options.opacity ?? 1
		this.positionPreview(this.lastEvent)
		PaintOverlay.$mountElement(wrapper, element)
	}

	/** Keep child animation independent of pointer translation. */
	private positionPreview(event: ViewDragEvent) {
		if (this.preview) {
			let offset = this.previewInView ? event.viewOffset : event.sceneOffset
			this.preview.transform = Matrix.i().translateBySelf(offset)
		}
	}

	/** Reprojects the last pointer input after the camera moves. */
	private onEdgeScroll = () => {
		if (this.lastEvent) {
			this.update(this.lastEvent.originalEvent)
		}
	}

	/** Commit a successful release. */
	private up(event: PaintPointerEvent) {
		if (this.matches(event)) {
			if (this.lastEvent) {
				this.update(event)
			}
			this.end(true)
		}
	}

	/** Loss of native ownership interrupts the gesture. */
	private lost(event: PaintPointerEvent) {
		if (this.matches(event)) {
			this.cancel()
		}
	}

	/** Cancel without triggering completion or inertia. */
	cancel = () => this.end(false)

	/** Drop state before releasing capture because capture loss is synchronous. */
	private end(success: boolean) {
		let start = this.startEvent
		if (!start) {
			return
		}

		this.target.off('hold:start', this.hold, this)
		start.renderer.off('lostpointercapture', this.lost, this)

		let last = this.lastEvent
		this.startEvent = this.lastEvent = undefined
		this.edgeScroll.cancel()
		this.setFollowingElement(null)

		let busy = this.view?.interactions.release(start.pointerId, this.cancel)
		this.view = undefined

		if (!busy && start.renderer.getPointerCapture(start.pointerId) === start.target) {
			start.renderer.releasePointerCapture(start.pointerId)
		}

		if (last) {
			try {
				this.fire(success ? 'finished' : 'cancelled', last)
			}
			finally {
				this.fire('ended', last)
			}
		}
	}

	/** Release listeners and outstanding capture. */
	dispose() {
		this.cancel()
		this.releaseTarget()
	}
}
