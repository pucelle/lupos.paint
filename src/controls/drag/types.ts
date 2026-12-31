import type {Point} from 'ff-kit'
import type {PaintElement} from '../../core'
import type {PaintPointerEvent} from '../../events'
import type {PaintViewRenderer} from '../../renderer'
import type {PaintView} from '../view'
import type {OverlayCoordinates} from '../view-overlay'


/** Represents the automatic scrolling settings shared by draggers and pointer trackers. */
export interface EdgeScrollOptions {

	/** Whether the camera scrolls near the viewport edges. Defaults to `true`. */
	autoScroll?: boolean

	/** The width of the edge band in logical pixels. Defaults to `30`. Set to `0` to disable scrolling. */
	edgeSize?: number

	/** The maximum scroll speed per axis in logical pixels per second. Defaults to `800`. */
	edgeSpeed?: number

	/** The delay in milliseconds after entering the edge band. Defaults to `0`. */
	edgeDelay?: number
}


/** Represents the appearance and positioning of a drag preview. */
export interface DragFollowingOptions {

	/** The coordinate space for placement and movement. Defaults to `'scene'`. */
	coordinates?: OverlayCoordinates

	/** The opacity of the preview. Defaults to `1`. */
	opacity?: number
}


/** Represents a cancellable request to start a drag. */
export class ViewDragStartEvent {

	/** The pointer press that initiated the gesture. */
	readonly originalEvent: PaintPointerEvent

	/** The element under the pointer at the initial press. */
	readonly target: PaintElement

	/** Whether a touch hold triggered the request. */
	readonly fromHold: boolean

	/** Whether a listener has vetoed this drag. */
	defaultPrevented = false

	/** Creates a request before the dragger claims the pointer. */
	constructor(event: PaintPointerEvent, fromHold: boolean) {
		this.originalEvent = event
		this.target = event.target
		this.fromHold = fromHold
	}

	/** Leaves the pointer available to another tool. */
	preventDefault() {
		this.defaultPrevented = true
	}
}


/** Represents the gesture and scrolling settings for a drag source. */
export interface ViewDraggerOptions extends EdgeScrollOptions {

	/** The view whose main renderer may start this drag. Omit to accept any renderer. */
	view?: PaintView

	/** The minimum movement in client pixels. Defaults to `3`. Set to `0` to start on press. */
	threshold?: number

	/** Whether a touch must be held before dragging. Defaults to `false`. */
	holdToStart?: boolean

	/** @internal The priority among competing gestures. Larger values win. Defaults to `2`. */
	$priority?: number

	/** Returns whether a press may initiate a drag. Defaults to accepting the primary button. */
	canStart?: (event: PaintPointerEvent) => boolean
}


/** Represents a drag sample in view and scene coordinates. */
export interface ViewDragEvent {

	/** The renderer that captured the pointer, which may belong to an overlay. */
	renderer: PaintViewRenderer

	/** The identifier of the captured pointer. */
	pointerId: number

	/** The input device type reported by the pointer event. */
	pointerType: string

	/** Whether a touch hold started the drag. */
	fromHold: boolean

	/** Returns the element currently under the sampled position, ignoring pointer capture. */
	getHitTarget(): PaintElement | null

	/** The original press target, retained throughout the drag. */
	target: PaintElement

	/** The initial pointer position in logical view pixels. */
	startViewPoint: Point

	/** The initial pointer position projected into the scene when the drag started. */
	startScenePoint: Point

	/** The current pointer position in logical view pixels. */
	viewPoint: Point

	/** The current scene position, including camera movement. */
	scenePoint: Point

	/** The total displacement in logical view pixels. */
	viewOffset: Point

	/** The total displacement in scene coordinates. */
	sceneOffset: Point

	/** The displacement since the previous sample in logical view pixels. */
	viewDelta: Point

	/** The displacement since the previous sample in scene coordinates. */
	sceneDelta: Point

	/** The most recent pointer input, reused when the camera scrolls. */
	originalEvent: PaintPointerEvent
}


/** Represents the events emitted during a drag. */
export interface DragEvents {

	/** Fired before the dragger claims the pointer. Call `preventDefault()` to veto the drag. */
	'will-start'(event: ViewDragStartEvent): void

	/** Fired when the dragger claims the pointer. */
	started(event: ViewDragEvent): void

	/** Fired when the pointer position changes in view or scene coordinates. */
	moved(event: ViewDragEvent): void

	/** Fired on a successful release, after any final movement. */
	finished(event: ViewDragEvent): void

	/** Fired when an active drag is interrupted. */
	cancelled(event: ViewDragEvent): void

	/** Fired after `finished` or `cancelled`, once the drag has released its resources. */
	ended(event: ViewDragEvent): void
}
