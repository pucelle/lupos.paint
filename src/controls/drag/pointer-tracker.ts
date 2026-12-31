import {DOMEvents, EventFirer} from 'lupos'
import type {Point} from 'ff-kit'
import type {PaintElement} from '../../core'
import type {PaintView} from '../view'
import {EdgeScroll} from './edge-scroll'
import type {EdgeScrollOptions} from './types'


/** Represents the settings for tracking a pointer without capture. */
export interface PointerTrackerOptions extends EdgeScrollOptions {

	/** Whether a primary button press inside the view finishes tracking. Defaults to `true`. */
	finishOnPointerDown?: boolean

	/** Whether to report movement outside the view. Outside presses never finish tracking. */
	trackOutside?: boolean
}


/** Represents a potential destination in the current viewport. */
export interface PointerTrackEvent {

	/** The pointer position in logical view pixels. */
	viewPoint: Point

	/** The pointer position in scene coordinates. */
	scenePoint: Point

	/** The element under the pointer, or `null` outside the view or over empty space. */
	target: PaintElement | null

	/** The native input used to compute this position. */
	originalEvent: PointerEvent
}


/** Represents events emitted during destination tracking. */
interface TrackerEvents {

	/** Fired on the first accepted movement or destination press. */
	started(event: PointerTrackEvent): void

	/** Fired on pointer movement and when edge scrolling changes the scene position. */
	moved(event: PointerTrackEvent): void

	/** Fired when the tool commits a destination. */
	finished(event: PointerTrackEvent): void

	/** Fired on cancellation or when tracking finishes without a destination. */
	cancelled(): void

	/** Fired after `finished` or `cancelled`. */
	ended(): void
}


/** 
 * Tracks a pointer without capture while the user chooses a destination.
 * Like select an end point or end target to create connection.
 */
export class PointerTracker extends EventFirer<TrackerEvents> {

	/** The view that owns this tracking session. */
	private view: PaintView

	/** The destination and scrolling settings for this tool. */
	private options: PointerTrackerOptions

	/** The automatic scroll controller for the current pointer position. */
	private edgeScroll = new EdgeScroll()

	/** The latest accepted destination, if any. */
	private lastEvent?: PointerTrackEvent

	/** The function that removes the document listeners for this session. */
	private releasePointer?: () => void

	/** The function that removes the current session's `Escape` shortcut. */
	private releaseShortcut?: () => void

	/** Creates a tool that starts listening when `start()` is called. */
	constructor(view: PaintView, options: PointerTrackerOptions = {}) {
		super()
		this.view = view
		this.options = options
	}

	/** Whether the command owns free movement. */
	get active(): boolean {
		return !!this.releasePointer
	}

	/** Only one free tool may be armed per view. */
	start() {
		let {renderer, interactions, input, shortcuts} = this.view
		if (this.active || !renderer.interactable || !renderer.scene || !this.view.enabled
			|| !interactions.$track(this.cancel, true)) {
			return
		}

		this.releasePointer = DOMEvents.onMany(renderer.el.ownerDocument, {
			pointermove: this.move,
			pointerdown: this.down,
			pointercancel: this.cancelContact,
		}, this, {capture: true})

		this.releaseShortcut = shortcuts.addExclusive('Escape', this.cancel)
		input.focus()
	}

	/** Returns an accepted destination unless a listener replaced the session or sample. */
	private sample(event: PointerEvent): PointerTrackEvent | undefined {
		let renderer = this.view.renderer
		if (!renderer.$readyForInput || event.pointerType && !event.isPrimary) {
			return
		}

		let point = renderer.clientToView({x: event.clientX, y: event.clientY})
		if (!point) {
			return
		}

		let inside = renderer.localBox.containsPoint(point) && renderer.el.contains(event.target as Node)
		if (!inside && (!this.options.trackOutside || event.type === 'pointerdown')) {
			this.edgeScroll.cancel()
			return
		}

		let first = !this.lastEvent

		let sample = this.lastEvent = {
			viewPoint: point,
			scenePoint: renderer.viewport.viewToScene(point),
			target: inside ? renderer.hitTest(point) : null,
			originalEvent: event,
		}

		if (first) {
			this.fire('started', sample)
		}

		return this.lastEvent === sample ? sample : undefined
	}

	/** Reports pointer movement and reuses the last input when the camera scrolls. */
	private move(event: PointerEvent) {
		let sample = this.sample(event)
		if (!sample) {
			return
		}

		this.fire('moved', sample)

		if (this.lastEvent === sample) {
			this.edgeScroll.update(this.view, sample.viewPoint, this.options, () => {
				if (this.lastEvent) {
					this.move(this.lastEvent.originalEvent)
				}
			})
		}
	}

	/** Consume only the destination press, before a dragger can claim it. */
	private down(event: PointerEvent) {
		if (event.button === 0 && this.options.finishOnPointerDown !== false && this.sample(event)) {
			event.preventDefault()

			this.view.renderer.$suppressClick(event.pointerId)
			event.stopPropagation()
			this.finish()
		}
	}

	/** Ignore cancellations belonging to other views or devices. */
	private cancelContact(event: PointerEvent) {
		if (this.lastEvent?.originalEvent.pointerId === event.pointerId) {
			this.cancel()
		}
	}

	/** Commit the latest destination, or cancel if no location is available. */
	finish() {
		this.end(this.lastEvent)
	}

	/** Release the tool without committing. */
	cancel = () => this.end()

	/** Disconnect before callbacks so a handler may immediately arm a new tool. */
	private end(result?: PointerTrackEvent) {
		if (!this.releasePointer) {
			return
		}

		this.releasePointer()
		this.releasePointer = undefined
		this.lastEvent = undefined
		this.edgeScroll.cancel()
		this.view.interactions.$track(this.cancel, false)
		this.releaseShortcut?.()
		this.releaseShortcut = undefined

		try {
			if (result) {
				this.fire('finished', result)
			}
			else {
				this.fire('cancelled')
			}
		}
		finally {
			this.fire('ended')
		}
	}

	/** Stop tracking and drop application callbacks. */
	dispose() {
		this.cancel()
		this.removeAllListeners()
	}
}
