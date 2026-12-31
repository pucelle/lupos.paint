import {Matrix, type Point} from 'ff-kit'
import type {PaintGroup} from '../../core'
import type {PaintTouchEvent, PaintWheelEvent, PaintMouseEvent} from '../../events'
import type {PaintViewRenderer} from '../../renderer'
import {getRenderScale} from '../../renderer/helpers/bounding-box'
import {ViewDragger} from '../drag/view-dragger'
import {InertialMovement} from './inertial-movement'
import type {Viewer} from './viewer'
import type {InteractiveTransform} from './viewer-animation'


/** To control the viewport camera by interactions. */
export class ViewerControl {

	/** The camera that receives navigation commands. */
	private viewer: Viewer

	/** The motion samples used to continue movement after a pan. */
	private inertia = new InertialMovement()

	/** Whether the spacebar temporarily enables panning. */
	private space = false

	/** The pending animation frame that combines wheel input into a single update. */
	private wheelFrame?: number

	/** The accumulated wheel transform waiting for the next frame. */
	wheelMatrix?: Matrix

	/** The initial camera transform, contact center, and distance for the current pinch. */
	private pinch?: {
		matrix: Matrix
		center: Point
		distance: number
		handle: InteractiveTransform
	}

	/** Creates the navigation handlers for a camera. */
	constructor(viewer: Viewer) {
		this.viewer = viewer
	}

	/** Current host. */
	private get renderer(): PaintViewRenderer {
		return this.viewer.renderer
	}

	/** Interrupt queued inputs independently of the paint scheduler. */
	stop() {
		this.pinch = undefined

		if (this.wheelFrame !== undefined) {
			cancelAnimationFrame(this.wheelFrame)
			this.wheelFrame = undefined
			this.wheelMatrix = undefined
		}
	}

	/** Registers native gestures and returns the cleanup function for this scene root. */
	listen(root: PaintGroup): () => void {
		let host = this.renderer.el
		let touchAction = host.style.touchAction

		host.style.touchAction = 'none'

		let releaseRoot = root.onMany({
			contextmenu: this.context,
			pointerdown: this.press,
			wheel: this.wheel,
			'pinch-zoom:start': this.startPinch,
			'pinch-zoom:transform': this.updatePinch,
			'pinch-zoom:end': this.endPinch,
		}, this)

		let releaseKeys = this.viewer.view.input.onMany({
			keydown: this.key,
			keyup: this.key,
			blur: this.blur,
		}, this)

		let dragger = this.bindPan(root)

		return () => {
			releaseRoot()
			releaseKeys()
			host.style.touchAction = touchAction
			dragger.dispose()
			this.blur()
		}
	}

	/** Registers pan handlers that share one interactive transform for the entire gesture. */
	private bindPan(root: PaintGroup): ViewDragger {
		let options = this.viewer.options
		let pan: InteractiveTransform

		let dragger = new ViewDragger(root, {
			view: this.viewer.view,
			autoScroll: false,
			$priority: 0,

			canStart: event => {
				let button = options.panButton ?? 'left'
				return !this.pinch && (this.space || event.pointerType === 'touch'
					|| !event.ctrlKey && !event.metaKey && ['left', 'middle', 'right'][event.button] === button)
			},
		})

		dragger.on('started', event => {
			pan = this.viewer.startInteractiveTransform()
			this.inertia.reset()
			this.samplePan(event.viewPoint)
		})

		dragger.on('moved', event => {
			pan.update(Matrix.i().translateBySelf(event.viewOffset))
			this.samplePan(event.viewPoint)
		})

		dragger.on('finished', () => {
			let result = options.inertia !== false && this.inertia.resolve(options.inertialAcceleration)
			if (result) {
				this.viewer.$coast(result.offset, result.duration)
			}
		})

		dragger.on('ended', () => pan.end())

		return dragger
	}

	/** Records motion only while the current pan can continue after release. */
	private samplePan(point: Point) {
		if (this.viewer.options.inertia !== false) {
			this.inertia.add(point, performance.now())
		}
	}

	/** A fresh press stops coasting even before reaching the pan threshold. */
	private press(event: PaintMouseEvent) {
		if (event.renderer === this.renderer && !this.pinch) {
			this.viewer.$stopInertia()
		}
	}

	/** Temporary spacebar panning. */
	private key(event: KeyboardEvent) {
		if (event.code === 'Space') {
			this.space = event.type === 'keydown' && !event.defaultPrevented && !event.isComposing
		}
	}

	/** Release modifiers when focus changes. */
	private blur() {
		this.space = false
		this.endPinch()
	}

	/** Prevent the browser menu only on this right-pan surface. */
	private context(event: PaintMouseEvent) {
		if (event.renderer === this.renderer && this.viewer.options.panButton === 'right') {
			event.preventDefault()
		}
	}

	/** Accumulate every normalized delta and present at most once per frame. */
	private wheel(event: PaintWheelEvent) {
		let mode = this.viewer.options.wheelTo ?? 'zoom'

		if (event.renderer !== this.renderer || event.defaultPrevented || mode === 'none') {
			return
		}

		event.preventDefault()

		let unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.renderer.height : 1
		let base = this.wheelMatrix ?? this.viewer.currentMatrix
		let zoom = (event.ctrlKey || event.metaKey) !== (mode === 'zoom')

		if (!this.wheelMatrix) {
			this.viewer.cancel()
		}

		if (zoom) {
			let scale = getRenderScale(base) * Math.exp(-event.deltaY * unit / 500)
			this.wheelMatrix = this.viewer.$scaled(base, scale, event.viewPoint)
		}
		else {
			this.wheelMatrix = base.translate(-event.deltaX * unit, -event.deltaY * unit)
		}

		this.wheelFrame ??= requestAnimationFrame(() => this.viewer.finish())
	}

	/** Measure both touch points in logical view units. */
	private pair(event: PaintTouchEvent): {center: Point; distance: number} | undefined {
		if (event.renderer !== this.renderer || event.touches.length !== 2) {
			return
		}

		let first = event.touches[0]
		let second = event.touches[1]
		let a = this.renderer.clientToView({x: first.clientX, y: first.clientY})
		let b = this.renderer.clientToView({x: second.clientX, y: second.clientY})

		if (!a || !b) {
			return
		}

		return {
			center: a.mix(b, 0.5),
			distance: a.distanceTo(b),
		}
	}

	/** Pinch takes over pending single-pointer pans. */
	private startPinch(event: PaintTouchEvent) {
		let pair = this.pair(event)
		if (pair?.distance) {
			this.viewer.view.interactions.cancel()
			let handle = this.viewer.startInteractiveTransform()
			this.pinch = {...pair, handle, matrix: this.viewer.currentMatrix.clone()}
		}
	}

	/** Apply scale and midpoint translation together. */
	private updatePinch(event: PaintTouchEvent) {
		let pair = this.pair(event)
		let start = this.pinch
		
		if (pair && start) {
			let scale = getRenderScale(start.matrix) * pair.distance / start.distance
			let matrix = this.viewer.$scaled(start.matrix, scale, start.center)
			matrix.translateBySelf(pair.center.sub(start.center))
			start.handle.update(matrix.multiply(start.matrix.inverse()))
		}
	}

	/** Release pinch ownership. */
	private endPinch(event?: PaintTouchEvent) {
		if (!event || event.renderer === this.renderer) {
			this.pinch?.handle.end()
			this.pinch = undefined
		}
	}
}
