import {Box, Direction, Matrix, NumberUtils, Point, type Coord, type MatrixLike} from 'ff-kit'
import {EventFirer, type PerFrameTransitionEasingName} from 'lupos'
import type {PaintElement} from '../../core'
import type {PaintViewPresentation, PaintViewRenderer} from '../../renderer'
import {fitContentBounds} from '../../renderer/helpers/export-bounds'
import {getPaintedBounds, getRenderScale} from '../../renderer/helpers/bounding-box'
import type {PaintView} from '../view'
import type {ViewerOptions, ViewerEvents, ViewerAnchorOptions, ViewPositionOptions} from './types'
import {type InteractiveTransform, ViewerAnimation} from './viewer-animation'
import {ViewerControl} from './viewer-control'
import {ViewerAnchor} from './viewer-anchor'
import {innerBox, reveal} from './viewer-constraints'


/** One camera per view. The renderer owns the displayed transform. */
export class Viewer extends EventFirer<ViewerEvents> {

	/** The view that owns this camera. */
	readonly view: PaintView

	/** The settings used to resolve navigation commands. */
	readonly options: ViewerOptions

	/** The native navigation handlers, omitted when the view uses `viewer: false`. */
	private control?: ViewerControl

	/** The shared animation clock and interactive transform owner. */
	private animation = new ViewerAnimation()

	/** The layout anchor that keeps a point fixed in the viewport. */
	private anchor?: ViewerAnchor

	/** Whether the camera is continuing a pan after pointer release. */
	private coasting = false

	/** Whether a transition has started and is waiting to settle. */
	private moving = false

	/** Whether the camera has presented a change since the last update ended. */
	private changed = false

	/** The last presented transform used to detect camera changes. */
	private presented?: Matrix

	/** The cleanup function for native gestures on the current scene root. */
	private releaseControls?: () => void

	/**
	 * Creates a camera. Passing `false` disables native gestures
	 * while keeping camera commands available.
	 */
	constructor(view: PaintView, options: ViewerOptions | false = {}) {
		super()
		this.view = view
		this.options = options || {}

		if (options !== false) {
			this.control = new ViewerControl(this)
		}
	}

	/** Renderer attached to this camera. */
	get renderer(): PaintViewRenderer {
		return this.view.renderer
	}

	/** The scene-to-view transform currently held by the renderer. */
	get currentMatrix(): Readonly<Matrix> {
		return this.renderer.viewport.transform
	}

	/** The pending wheel or animation target, falling back to the current transform. */
	get targetMatrix(): Readonly<Matrix> {
		return this.control?.wheelMatrix ?? this.animation.target ?? this.currentMatrix
	}

	/** Current scene origin in logical view coordinates. */
	get currentPosition(): Point {
		let {e, f} = this.currentMatrix
		return new Point(e, f)
	}

	/** Pending scene origin after navigation completes. */
	get targetPosition(): Point {
		let {e, f} = this.targetMatrix
		return new Point(e, f)
	}

	/** Zoom magnitude including rotated views. */
	get currentZoom(): number {
		return getRenderScale(this.currentMatrix)
	}

	/** The zoom level after pending wheel input or animation completes. */
	get targetZoom(): number {
		return getRenderScale(this.targetMatrix)
	}

	/** Scene area visible in the physical host. */
	get visibleBox(): Box | null {
		return this.renderer.viewport.getVisibleBox(this.renderer.width, this.renderer.height)
	}

	/** Visible artwork for explicit fitting. */
	private get content(): Box | null {
		let scene = this.renderer.scene
		return scene && getPaintedBounds(scene.root)
	}

	/** Visible content area in logical view units. */
	get contentViewBox(): Box {
		return innerBox(this.renderer.localBox, this.options.padding)
	}

	/** Stop motion without jumping. */
	cancel() {
		this.interrupt()
		this.settle()
	}

	/** Stop competing writers without splitting a continuous operation. */
	private interrupt() {
		this.coasting = false
		this.animation.cancel()
		this.control?.stop()
		this.anchor = undefined
	}

	/** Complete the pending command immediately. */
	finish() {
		this.reset(this.constrain(this.targetMatrix.clone()))
	}

	/** Apply an explicit transform immediately. */
	reset(matrix: MatrixLike = Matrix.i()) {
		this.interrupt()
		this.renderer.viewport.transform = matrix
		this.settle()
	}

	/** @internal Apply constrained movement from wheel, minimap or edge scrolling. */
	$scrollBy(x: number, y: number): boolean {
		let before = this.currentMatrix
		this.reset(this.constrain(before.translate(x, y)))
		return !before.equals(this.currentMatrix)
	}

	/** Keep one logical pixel in the padded viewport. */
	private constrain(matrix: Matrix): Matrix {
		let box = this.renderer.scene?.root.worldBox

		if (this.options.limitViewRange === false || !box || !this.renderer.width || !this.renderer.height) {
			return matrix
		}

		let area = this.contentViewBox
		let b = matrix.transformBox(box)

		return matrix.translateSelf(
			Math.max(0, area.left + 1 - b.right) + Math.min(0, area.right - 1 - b.left),
			Math.max(0, area.top + 1 - b.bottom) + Math.min(0, area.bottom - 1 - b.top)
		)
	}

	/** Keep drag and its inertia in one operation. */
	private begin() {
		if (!this.moving) {
			this.moving = true
			this.fire('view-transition-started')
		}
	}

	/** Wait until the final camera change has actually been presented. */
	private settle() {
		if (this.animation.running
			|| this.control?.wheelMatrix
			|| !this.presented?.equals(this.currentMatrix)
		) {
			return
		}

		let moving = this.moving
		let changed = this.changed

		this.changed = this.moving = false

		if (moving) {
			this.fire('view-transition-ended')
		}

		if (changed && !this.moving) {
			this.fire('view-update-ended', this.presented.clone())
		}
	}

	/** Retarget the current frame. Reflection changes cannot be continuously inverted. */
	private animate(matrix: Matrix, coast?: number, easing?: PerFrameTransitionEasingName) {
		let end = this.constrain(matrix)
		let start = this.currentMatrix
		let options = this.options.transition
		let duration = coast ?? (options === false ? 0 : options?.duration ?? 180)

		if (duration <= 0 || start.equals(end) || start.getDeterminant() * end.getDeterminant() <= 0) {
			this.reset(end)
			return
		}

		this.interrupt()

		let delay = !coast && options ? options.delay ?? 0 : 0
		let curve = easing ?? (options && options.easing || 'ease-out-cubic')
		this.coasting = coast !== undefined

		this.animation.play(
			start, end, duration, delay, curve,
			next => { this.renderer.viewport.transform = next },
			() => this.finish()
		)

		this.begin()
	}

	/** @internal Pressing to interrupt inertia does not release a layout anchor. */
	$stopInertia() {
		if (this.coasting) {
			this.cancel()
		}
	}

	/** @internal Continue recent pan motion without another start event. */
	$coast(offset: Coord, duration: number) {
		this.animate(
			this.currentMatrix.translateBy(offset),
			duration,
			this.options.inertialEasing ?? 'ease-out-cubic'
		)
	}

	/** Apply cumulative view-space changes from one initial frame. */
	startInteractiveTransform(): InteractiveTransform {
		this.interrupt()

		let handle = this.animation.interactive(
			this.currentMatrix.clone(),
			next => { this.renderer.viewport.transform = this.constrain(next) },
			() => this.settle()
		)

		this.begin()

		return handle
	}

	/** Translate in view units. */
	moveBy(delta: Coord) {
		this.animate(this.targetMatrix.translateBy(delta))
	}

	/** Set the view-space translation of the scene origin. */
	moveTo(point: Coord) {
		let target = this.targetMatrix
		this.animate(target.translate(point.x - target.e, point.y - target.f))
	}

	/** @internal Zoom around a point expressed in view coordinates. */
	$scaled(matrix: Readonly<Matrix>, zoom: number, point: Coord): Matrix {
		let options = this.options
		let limited = NumberUtils.clamp(zoom, options.minZoom ?? 0.1, options.maxZoom ?? 10)

		return matrix.translate(-point.x, -point.y)
			.scaleSelf(limited / getRenderScale(matrix))
			.translateBySelf(point)
	}

	/** Animate to an absolute zoom. */
	setZoom(zoom: number, origin: Coord = this.contentViewBox.center) {
		this.animate(this.$scaled(this.targetMatrix, zoom, origin))
	}

	/** Relative zoom from the latest command. */
	zoomBy(scale: number, origin?: Coord) {
		this.setZoom(this.targetZoom * scale, origin)
	}

	/** Increase zoom one step. */
	zoomIn(origin?: Coord) {
		this.setZoom(this.getNextZoom(1), origin)
	}

	/** Decrease zoom one step. */
	zoomOut(origin?: Coord) {
		this.setZoom(this.getNextZoom(-1), origin)
	}

	/** Returns the next zoom step, snapping to nearby integers or reciprocals. */
	private getNextZoom(direction: number): number {
		let current = this.targetZoom
		let options = this.options
		let step = options.zoomStep && options.zoomStep > 1 ? options.zoomStep : 1.25
		let next = current * step ** direction

		if (options.zoomRounded !== false && current > 0) {
			let boundary = current * Math.sqrt(step) ** direction
			let round = direction > 0 ? Math.ceil : Math.floor
			let stop = boundary >= 1 ? round(boundary) : -1 / round(-1 / boundary)

			if ((current - 1) * (next - 1) <= 0 && current !== 1) {
				next = 1
			}
			else if (stop > 0 && Math.abs(Math.log(stop / next)) <= Math.log(step) / 2) {
				next = stop
			}
		}

		return next
	}

	/** Fit all visible artwork. */
	fitContent(options?: ViewPositionOptions) {
		let box = this.content
		if (box) {
			this.fitBox(box, options)
		}
	}

	/** Apply global limits and a per-command maximum. */
	fitBox(box: Box, options: ViewPositionOptions = {}) {
		let matrix = fitContentBounds(box, this.contentViewBox)
		let zoom = Math.min(getRenderScale(matrix), options.maxZoom ?? Infinity)

		this.position(this.$scaled(matrix, zoom, matrix.transformPoint(box.center)), options)
	}

	/** Center at the pending zoom. */
	centerContent(options?: ViewPositionOptions) {
		let box = this.content
		if (box) {
			this.centerBox(box, options)
		}
	}

	/** Optionally align the leading edge on each oversized axis. */
	centerBox(box: Box, options: ViewPositionOptions = {}) {
		let area = this.contentViewBox
		let matrix = this.targetMatrix
		let b = matrix.transformBox(box)

		this.position(matrix.translate(
			options.ensureTopLeft && b.width >= area.width ? area.left - b.left : area.centerX - b.centerX,
			options.ensureTopLeft && b.height >= area.height ? area.top - b.top : area.centerY - b.centerY
		), options)
	}

	/** Resolve an optional second box in the same animation. */
	private position(matrix: Matrix, options: ViewPositionOptions) {
		let box = options.ensureVisible
		this.animate(box ? reveal(matrix, box, this.contentViewBox) : matrix)
	}

	/** Move only enough to reveal a box. */
	ensureVisible(box: Box) {
		let target = this.targetMatrix
		let next = reveal(target.clone(), box, this.contentViewBox)
		if (!next.equals(target)) {
			this.animate(next)
		}
	}

	/** Whether a layout anchor is active. */
	hasAnchored(): boolean {
		return !!this.anchor
	}

	/** Preserve the current point until layout, related transitions or manual release. */
	anchorElement(
		element: PaintElement,
		direction = Direction.Center,
		options: ViewerAnchorOptions = {}
	): () => void {
		if (!element.localBox || !element.scene || element.scene !== this.renderer.scene) {
			throw new Error('Anchor requires a measured element in this view')
		}

		this.cancel()

		let anchor = this.anchor = new ViewerAnchor(element, direction, this.currentMatrix, options)

		return () => {
			if (this.anchor === anchor) {
				this.anchor = undefined
			}
		}
	}

	/** Correct after world transforms settle before drawing the same frame. */
	private adjust = (): boolean => {
		let anchor = this.anchor

		if (!anchor || anchor.element.scene !== this.renderer.scene || !anchor.element.localBox) {
			this.anchor = undefined
			return false
		}

		return this.renderer.viewport.$setTransform(this.constrain(anchor.correct(this.currentMatrix)))
	}

	/** Compare successful presentations, ignoring artwork-only redraws. */
	private rendered(frame: PaintViewPresentation) {
		let anchor = this.anchor
		if (anchor && frame.sceneChanged && anchor.shouldRelease()) {
			this.anchor = undefined
		}

		let current = this.currentMatrix
		
		if (!this.presented?.equals(current)) {
			this.presented = current.clone()
			this.changed = true
			this.fire('view-updated', this.presented.clone(), this.targetMatrix.clone())
		}

		this.settle()
	}

	/** @internal Starts observing the renderer after the view connects to a scene. */
	$connect() {
		this.presented = this.currentMatrix.clone()
		this.renderer.$adjustView = this.adjust
		this.renderer.on('rendered', this.rendered, this)
		this.releaseControls = this.control?.listen(this.renderer.scene!.root)
	}

	/** @internal Stops motion and releases the controls for the previous scene. */
	$disconnect() {
		this.renderer.$adjustView = undefined
		this.renderer.off('rendered', this.rendered, this)
		this.interrupt()
		this.moving = this.changed = false
		this.releaseControls?.()
		this.releaseControls = undefined
	}
}
