import {Point} from 'ff-kit'
import type {PaintElement, PaintScene} from '../core'
import type {PaintViewRenderer} from '../renderer'
import type {PaintInteractEvents} from './types'


/** One DOM input mapped into the presenting view. */
export interface PaintEventPosition {
	clientPoint: Point
	viewPoint: Point
	scenePoint: Point
}


/** Paint targets are independent of native event targets, including nested SVG content. */
export class PaintElementEvent<E extends Event = Event> {

	/** Original input, also available for device-specific properties. */
	readonly originalEvent: E

	/** May differ from the original event for generated boundary events. */
	readonly type: keyof PaintInteractEvents

	/** Originating view and scene at dispatch time. */
	readonly renderer: PaintViewRenderer
	readonly scene: PaintScene

	/** Logical target and the opposite side of a hover boundary. */
	readonly target: PaintElement
	readonly relatedTarget: PaintElement | null

	/** Positions shared across the propagation path. */
	readonly clientPoint: Readonly<Point>
	readonly viewPoint: Readonly<Point>
	readonly scenePoint: Readonly<Point>

	/** Current receiver and lazily inverted position. */
	private receiver: PaintElement
	private local?: Point

	/** Stop after the current listener list. */
	private stopped = false

	constructor(
		renderer: PaintViewRenderer,
		original: E,
		type: keyof PaintInteractEvents,
		target: PaintElement,
		position: PaintEventPosition,
		related: PaintElement | null = null
	) {
		this.renderer = renderer
		this.scene = renderer.scene!
		this.originalEvent = original
		this.type = type
		this.target = this.receiver = target
		this.relatedTarget = related
		this.clientPoint = position.clientPoint
		this.viewPoint = position.viewPoint
		this.scenePoint = position.scenePoint
	}

	/** Enter and leave are dispatched separately to each affected ancestor. */
	get bubbles(): boolean {
		return !this.type.endsWith('enter') && !this.type.endsWith('leave')
	}

	/** Element whose listeners are currently running. */
	get currentTarget(): PaintElement {
		return this.receiver
	}

	/** @internal Advance one step along the original propagation path. */
	$setCurrentTarget(node: PaintElement) {
		this.receiver = node
		this.local = undefined
	}

	/** Position relative to the current receiver. */
	get localPoint(): Readonly<Point> {
		return this.local ??= this.getLocalPoint(this.receiver)
	}

	/** Convert a scene position into another element's coordinates. */
	getLocalPoint(element: PaintElement): Point {
		let point = element.sceneToLocal(this.scenePoint)
		if (!point) {
			throw new RangeError('Cannot invert a singular element transform.')
		}

		return point
	}

	/** Whether the native default action was canceled. */
	get defaultPrevented(): boolean {
		return this.originalEvent.defaultPrevented
	}

	/** Cancel the default browser action where supported. */
	preventDefault() {
		this.originalEvent.preventDefault()
	}

	/** Whether further ancestors should be skipped. */
	get propagationStopped(): boolean {
		return this.stopped
	}

	/** Stop both propagation paths after the current receiver. */
	stopPropagation() {
		this.stopped = true
		this.originalEvent.stopPropagation()
	}
}


/** Mouse buttons and keyboard modifiers common to pointer and wheel input. */
export class PaintMouseEvent<E extends MouseEvent = MouseEvent> extends PaintElementEvent<E> {

	get button(): number { return this.originalEvent.button }
	get buttons(): number { return this.originalEvent.buttons }
	get altKey(): boolean { return this.originalEvent.altKey }
	get ctrlKey(): boolean { return this.originalEvent.ctrlKey }
	get shiftKey(): boolean { return this.originalEvent.shiftKey }
	get metaKey(): boolean { return this.originalEvent.metaKey }
}


/** Capture belongs to the view and current listener, including a bubbling ancestor. */
export class PaintPointerEvent extends PaintMouseEvent<PointerEvent> {

	get pointerId(): number { return this.originalEvent.pointerId }
	get pointerType(): string { return this.originalEvent.pointerType }
	get isPrimary(): boolean { return this.originalEvent.isPrimary }
	get pressure(): number { return this.originalEvent.pressure }

	/** Route subsequent pointer events to the current receiver. */
	setPointerCapture() {
		this.renderer.setPointerCapture(this.pointerId, this.currentTarget)
	}

	/** Release only this receiver's capture. */
	releasePointerCapture() {
		if (this.hasPointerCapture()) {
			this.renderer.releasePointerCapture(this.pointerId)
		}
	}

	/** Check the logical receiver, independent of the native host. */
	hasPointerCapture(): boolean {
		return this.renderer.getPointerCapture(this.pointerId) === this.currentTarget
	}
}


/** Preserve the browser's wheel units. */
export class PaintWheelEvent extends PaintMouseEvent<WheelEvent> {

	get deltaX(): number { return this.originalEvent.deltaX }
	get deltaY(): number { return this.originalEvent.deltaY }
	get deltaZ(): number { return this.originalEvent.deltaZ }
	get deltaMode(): number { return this.originalEvent.deltaMode }
}


/** The changed contact owning this logical dispatch. */
export class PaintTouchEvent extends PaintElementEvent<TouchEvent> {

	/** @internal Set before propagation. */
	$touch!: Touch

	/** Contact whose coordinates and initial target are used. */
	get touch(): Touch { return this.$touch }
	get touches(): TouchList { return this.originalEvent.touches }
	get changedTouches(): TouchList { return this.originalEvent.changedTouches }
}
