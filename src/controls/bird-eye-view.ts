import {DOMEvents} from 'lupos'
import {Point, type Coord} from 'ff-kit'
import {CanvasRenderer, type PaintViewRenderer} from '../renderer'
import {PaintOverlay, type PaintView} from './view'
import {Polygon} from '../elements'
import type {LayoutSpacing, PaintScene} from '../core'


/** Represents the appearance and navigation settings of a bird's-eye view. */
export interface BirdEyeViewOptions {

	/** The unattached renderer for the overview. Defaults to a new `CanvasRenderer`. */
	renderer?: PaintViewRenderer

	/** The overview width in logical pixels. Defaults to `240`. */
	width?: number

	/** The overview height in logical pixels. Defaults to `150`. */
	height?: number

	/** The space around the fitted scene. Defaults to `8` on each side. */
	padding?: LayoutSpacing

	/** Whether to render simplified artwork in the overview. Defaults to `true`. */
	simplifyDetails?: boolean

	/** Whether to defer overview updates until scene transitions end. Defaults to `true`. */
	deferDuringTransitions?: boolean

	/** Whether clicking or dragging the overview pans the main view. Defaults to `true`. */
	interactive?: boolean

	/** The indicator border color. Defaults to `#397dec`. */
	stroke?: string

	/** The indicator fill color at 15% opacity. Defaults to `#397dec`. */
	fill?: string
}


/** Represents a fitted overview of a scene with an indicator for the main viewport. */
export class BirdEyeView {

	/** The renderer that fits the shared scene into the overview. */
	readonly renderer: PaintViewRenderer

	/** The polygon that outlines the main viewport in overview coordinates. */
	readonly indicator: Polygon

	/** The scene shared by both views. */
	private scene: PaintScene

	/** The main view controlled by the overview. */
	private target: PaintView

	/** The overlay that draws the indicator independently of the shared scene. */
	private overlay: PaintOverlay

	/** Whether the overview waits for scene transitions to finish before redrawing. */
	private deferred: boolean

	/** Whether the overview has been permanently disposed. */
	private closed = false

	/** The cleanup function for pointer listeners retained across temporary removal. */
	private releasePointer?: () => void

	/** The captured pointer and its initial offset from the viewport center in scene units. */
	private drag?: {id: number, offset: Point}

	/** Creates an overview for an attached main view. Call `appendTo()` to start rendering. */
	constructor(target: PaintView, options: BirdEyeViewOptions = {}) {
		let scene = target.renderer.scene
		if (!scene || options.renderer?.scene) {
			throw new Error('Expected an attached main view and an unattached overview')
		}

		this.scene = scene
		this.target = target

		target.on('disposed', this.dispose, this)
		this.deferred = options.deferDuringTransitions ?? true

		let renderer = this.renderer = options.renderer ?? new CanvasRenderer()
		renderer.resize(options.width ?? 240, options.height ?? 150)
		renderer.interactable = false
		renderer.fitContent = true
		renderer.padding = options.padding ?? 8
		renderer.simplifyDetails = options.simplifyDetails ?? true

		this.overlay = new PaintOverlay(renderer)
		this.indicator = new Polygon([], options.fill ?? '#397dec')
		this.indicator.fillOpacity = 0.15
		this.indicator.stroke = options.stroke ?? '#397dec'
		this.indicator.disabled = true
		this.overlay.viewLayer.appendChild(this.indicator)
		this.overlay.renderer.interactable = false

		if (options.interactive ?? true) {
			renderer.el.style.touchAction = 'none'

			this.releasePointer = DOMEvents.onMany(renderer.el, {
				pointerdown: this.pointer,
				pointermove: this.pointer,
				pointerup: this.end,
				pointercancel: this.end,
				lostpointercapture: this.end,
			}, this, {delegate: false})
		}
	}

	/** Attaches or moves the overview to a container and starts tracking the main viewport. */
	appendTo(container: Element) {
		if (this.closed || this.target.renderer.scene !== this.scene) {
			throw new Error('Overview has no active target')
		}

		if (!this.renderer.scene) {
			this.scene.addRenderer(this.renderer, {
				deferDuringTransitions: this.deferred
			})

			this.target.renderer.on('rendered', this.sync, this)
			this.target.renderer.on('detached', this.remove, this)
			this.renderer.on('rendered', this.sync, this)
		}

		this.renderer.appendTo(container)
		this.overlay.$mount()
		this.sync()
	}

	/** Projects all four viewport corners into the overview to preserve rotation. */
	private sync() {
		let main = this.target.renderer

		if (!main.$readyForInput || !this.renderer.$readyForInput) {
			return
		}

		let box = main.localBox
		let project = this.renderer.viewport.transform.multiply(main.viewport.transform.inverse())
		
		this.indicator.points = [
			box.topLeft,
			box.topRight,
			box.bottomRight,
			box.bottomLeft
		].map(p => project.transformPoint(p))
	}

	/** Pans the main view as the captured pointer moves across the overview. */
	private pointer(event: PointerEvent) {
		let main = this.target.renderer
		let viewport = main.viewport
		let point = this.renderer.clientToView({x: event.clientX, y: event.clientY})

		if (!point || !main.$readyForInput || !this.renderer.$readyForInput) {
			return
		}

		let scene = this.renderer.viewport.viewToScene(point)
		let center = main.localBox.center

		if (event.type === 'pointerdown' && event.button === 0 && !this.drag) {
			this.renderer.el.setPointerCapture(event.pointerId)
			let inside = main.localBox.containsPoint(viewport.sceneToView(scene))

			// Preserve the grab point inside the indicator. An outside press recenters it.
			this.drag = {
				id: event.pointerId,
				offset: inside ? scene.sub(viewport.viewToScene(center)) : new Point()
			}
		}

		if (this.drag?.id === event.pointerId) {
			this.center(scene.sub(this.drag.offset))
		}
	}

	/** Centers the main view on a scene point without changing its zoom or rotation. */
	private center(point: Coord) {
		let main = this.target.renderer
		let delta = main.localBox.center.sub(main.viewport.sceneToView(point))
		this.target.viewer.$scrollBy(delta.x, delta.y)
	}

	/** Ends the active drag and ignores events from other pointers. */
	private end(event?: PointerEvent) {
		if (this.drag && (!event || event.pointerId === this.drag.id)) {
			let id = this.drag.id
			this.drag = undefined

			if (this.renderer.el.hasPointerCapture(id)) {
				this.renderer.el.releasePointerCapture(id)
			}
		}
	}

	/** Stops rendering and detaches both surfaces until the next call to `appendTo()`. */
	remove() {
		this.end()

		this.target.renderer.off('rendered', this.sync, this)
		this.target.renderer.off('detached', this.remove, this)
		this.renderer.off('rendered', this.sync, this)

		this.scene.removeRenderer(this.renderer)
		this.renderer.remove()
		this.overlay.renderer.remove()
	}

	/** Permanently releases the overview and its listeners while keeping the shared scene intact. */
	dispose() {
		if (this.closed) {
			return
		}

		this.target.off('disposed', this.dispose, this)
		this.closed = true

		this.remove()
		this.overlay.dispose()

		this.releasePointer?.()
		this.releasePointer = undefined
	}
}
