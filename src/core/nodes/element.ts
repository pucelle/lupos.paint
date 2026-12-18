import {disconnect as disconnectGestures} from '../../events/gesture-events'
import type {PaintHitTestMode, PaintInteractEvents} from '../../events'
import {PaintElementFlags, PaintElementType} from '../paint-types'
import type {Circle, Ellipse, Image, Path, Rect, Shape, TextBlock} from '../../elements'
import {PaintTransitionState, TransitionFrame} from '../../transitions/transition-state'
import {applyMixins, Box, Matrix, MatrixLike, ObjectUtils, Point} from 'ff-kit'
import {EventFirer} from 'lupos'
import {connectPaintBindings, disconnectPaintBindings} from '../../bindings/connection'
import type {ClipPath} from '../../elements/clip-path'
import type {Mask} from '../../elements/mask'
import {LayoutOptions, snapshotLayoutOptions} from '../layout-options'
import {IntrinsicSizes, LayoutAxis, LayoutConstraints} from '../layout-types'
import {PaintDirty} from '../dirty'
import {checkResourceCycle, PaintResource} from '../resource'
import {PaintNode, PaintNodeType} from './node'


/** Non-bubbling notifications emitted by the active playback controller. */
export interface PaintTransitionEvents {
	'transition-enter-started': () => void
	'transition-enter-ended': () => void
	'transition-leave-started': () => void
	'transition-leave-ended': () => void
}


/** All listener signatures available on a concrete Paint element. */
export type PaintElementEvents<E> = E & PaintTransitionEvents & PaintInteractEvents


/** Share the structural operations of PaintNode with comments. */
export interface PaintElement<E = {}> extends PaintNode {}


/** An element participates in measurement, placement and scene presentation. */
export abstract class PaintElement<E = {}> extends EventFirer<PaintElementEvents<E>> {

	/** Retain custom event types for :on inference through subclasses without emitting a field. */
	declare protected readonly $eventTypes: PaintElementEvents<E>

	/** Built-in representation used for exact renderer dispatch. */
	get elementType(): PaintElementType {
		return PaintElementType.None
	}

	/** Store renderer constants once per prototype and inherit parent categories. */
	protected static defineElementType(type: PaintElementType, flag = PaintElementFlags.None) {
		Object.defineProperty(this.prototype, 'elementType', {value: type})

		if (flag) {
			let value = this.prototype.elementFlags | flag
			Object.defineProperty(this.prototype, 'elementFlags', {value})
		}
	}

	/** Whether this is a Shape instance or a subclass. */
	isShape(): this is Shape {
		return (this.elementFlags & PaintElementFlags.Shape) !== 0
	}

	/** Whether this is a Path instance or a subclass. */
	isPath(): this is Path {
		return (this.elementFlags & PaintElementFlags.Path) !== 0
	}

	/** Whether this is a TextBlock instance or a subclass. */
	isTextBlock(): this is TextBlock {
		return (this.elementFlags & PaintElementFlags.TextBlock) !== 0
	}

	/** Whether this is a Rect instance or a subclass. */
	isRect(): this is Rect {
		return this.elementType === PaintElementType.Rect
	}

	/** Whether this is a Circle instance or a subclass. */
	isCircle(): this is Circle {
		return this.elementType === PaintElementType.Circle
	}

	/** Whether this is an Ellipse instance or a subclass. */
	isEllipse(): this is Ellipse {
		return this.elementType === PaintElementType.Ellipse
	}

	/** Whether this is an Image instance or a subclass. */
	isImage(): this is Image {
		return this.elementType === PaintElementType.Image
	}

	/** Groups and components override the default element kind. */
	get nodeType(): PaintNodeType.Element | PaintNodeType.Group | PaintNodeType.Component {
		return PaintNodeType.Element
	}

	/** Authored transform, independent of placement by a layout. */
	private localTransform = Matrix.i()

	/** Translation assigned by the current parent. */
	private _layoutOffset = new Point()

	/** Local alpha multiplier. */
	private alpha = 1

	/** Allocated only while an effect contributes to this element. */
	private transitionState?: PaintTransitionState

	/** @internal Update one effect without assigning observed inputs. */
	$setTransitionFrame(key: object, frame: TransitionFrame | null) {
		if (!frame && !this.transitionState?.frames.has(key)) {
			return
		}

		let state = this.transitionState ??= new PaintTransitionState()
		let flags = state.update(key, frame)

		if (!state.frames.size) {
			this.transitionState = undefined
		}
		
		this.invalidate(flags)
	}

	/** @internal Local opacity for renderers that inherit their parent's opacity. */
	get $effectiveOpacity() {
		return this.alpha * (this.transitionState?.opacity ?? 1)
	}

	/** Currently visible path fraction. */
	protected get transitionReveal() {
		return this.transitionState?.reveal ?? 1
	}

	/** Intrinsic bounds measured before arrangement. */
	private measured: Box | null | undefined

	/** Instructions consumed by the parent, preserved when moving this node. */
	private _layout: Readonly<LayoutOptions> | null = null

	/** Lazily derived from the current authored content. */
	private intrinsic: IntrinsicSizes | undefined

	/** Last constrained query, independent of the committed placement. */
	private query: {limits: LayoutConstraints, box: Box | null} | undefined

	/** Width assigned by the parent. */
	protected allocatedWidth: number | null = null

	/** Height assigned by the parent. */
	protected allocatedHeight: number | null = null

	/** Bounds including the final placements of children. */
	protected bounds: Box | null = null

	/** Composed transform from local coordinates to scene coordinates. */
	private world = Matrix.i()

	/** Effective opacity including ancestors. */
	private combinedAlpha = 1

	/** Combined visibility does not affect the layout box. */
	private shown = true

	/** @internal Allocated only when the element references a resource. */
	$resources: Map<string, PaintResource> | null = null

	constructor() {
		super()
		this.initNode()
	}

	/** Newly mounted elements need their initial geometry and inherited properties. */
	protected onAttach(direct = true) {
		connectPaintBindings(this, direct)

		if (this.$resources) {
			for (let resource of this.$resources.values()) {
				resource.$use(this)
			}
		}

		if (this.parent) {
			this.invalidate(PaintDirty.All)
		}
	}

	/** Stop pending work while the old scene is still available. */
	protected onDetach() {
		disconnectPaintBindings(this)
		disconnectGestures(this)
		this.transitionState = undefined

		if (this.$resources) {
			for (let resource of this.$resources.values()) {
				resource.$release(this)
			}
		}

		this.scene!.$updater.detach(this)
		this.removeAllListeners()
	}

	/** Clip the element or the entire group in its local coordinates. */
	get clipPath(): ClipPath | null {
		return this.$resources?.get('clipPath') as ClipPath ?? null
	}

	set clipPath(value: ClipPath | null) {
		if (this.clipPath !== value) {
			this.setResource('clipPath', value)
			this.invalidatePaint()
		}
	}

	/** Use an independent content tree as a mask. */
	get mask(): Mask | null {
		return this.$resources?.get('mask') as Mask ?? null
	}

	set mask(value: Mask | null) {
		if (this.mask !== value) {
			this.setResource('mask', value)
			this.invalidatePaint()
		}
	}

	/** Change subscriptions only after the proposed resource graph is valid. */
	protected setResource(key: string, resource: PaintResource | null) {
		let previous = this.$resources?.get(key)
		if (resource) {
			checkResourceCycle(this, resource)
			this.$resources ??= new Map()
			this.$resources.set(key, resource)
		}
		else {
			this.$resources?.delete(key)
		}

		if (this.connected) {
			previous?.$release(this)
			resource?.$use(this)
		}
	}

	/** Parent-facing layout configuration, compared by value for template updates. */
	get layout(): Readonly<LayoutOptions> | null {
		return this._layout
	}

	set layout(value: LayoutOptions | null) {
		let previous = this._layout
		if (!ObjectUtils.deepEqual(previous, value)) {
			this._layout = snapshotLayoutOptions(value)

			let before = previous?.shift
			let after = this._layout?.shift
			if ((before?.x ?? 0) !== (after?.x ?? 0) || (before?.y ?? 0) !== (after?.y ?? 0)) {
				this.invalidate(PaintDirty.Transform)
			}

			this.parent?.$layoutOptionsChanged(this, previous, this._layout)
		}
	}

	/** @internal Clear only state assigned by the previous parent. */
	$resetLayout() {
		this._layoutOffset = new Point()
		this.allocatedWidth = null
		this.allocatedHeight = null
		this.query = undefined
	}

	/** Replace the local transform to schedule a new measurement. */
	get transform(): Readonly<Matrix> {
		return this.localTransform
	}

	set transform(value: MatrixLike) {
		if (!this.localTransform.equals(value)) {
			this.localTransform = Matrix.fromMatrixLike(value)
			this.invalidate(PaintDirty.Transform | PaintDirty.Layout)
		}
	}

	/** Hide painting of this subtree without changing its layout. */
	private _visible: boolean = true

	get visible(): boolean {
		return this._visible
	}

	set visible(value: boolean) {
		if (this._visible !== value) {
			this._visible = value
			this.invalidate(PaintDirty.Visibility)
		}
	}

	/** Whether interaction handlers should ignore this element. */
	private _disabled: boolean = false

	get disabled(): boolean {
		return this._disabled
	}

	set disabled(value: boolean) {
		if (this._disabled !== value) {
			this._disabled = value
			this.invalidate(PaintDirty.Interaction)
		}
	}

	/** Select the hit geometry without changing the drawing. */
	private _hitTestMode: PaintHitTestMode = 'auto'

	get hitTestMode() {
		return this._hitTestMode
	}

	set hitTestMode(value: PaintHitTestMode) {
		if (this._hitTestMode !== value) {
			this._hitTestMode = value
			this.invalidate(PaintDirty.Interaction)
		}
	}

	/** Cursor requested by the interactive renderer. */
	private _cursor: string = 'auto'

	get cursor(): string {
		return this._cursor
	}

	set cursor(value: string) {
		if (this._cursor !== value) {
			this._cursor = value
			this.invalidate(PaintDirty.Interaction)
		}
	}

	/** A change to opacity affects painting only. */
	get opacity() {
		return this.alpha
	}

	set opacity(value: number) {
		if (value !== this.alpha) {
			this.alpha = value
			this.invalidate(PaintDirty.Opacity)
		}
	}

	/** Placement relative to the parent, applied after the authored transform. */
	get layoutOffset(): Readonly<Point> {
		return this._layoutOffset
	}

	/** @internal Place this child without overwriting its own transform or intrinsic size. */
	$setLayoutOffset(x: number, y: number) {
		if (this._layoutOffset.x !== x || this._layoutOffset.y !== y) {
			this._layoutOffset = new Point(x, y)
			this.invalidate(PaintDirty.Transform)
		}
	}

	/** Fixed graphics keep their authored geometry. */
	get layoutAxes(): LayoutAxis {
		return LayoutAxis.None
	}

	/** @internal Whether changing content can leave the outer measurements intact. */
	get $layoutBoundary(): boolean {
		return false
	}

	/** @internal Commit parent allocation without invalidating the intrinsic measurement. */
	$setLayoutSize(width: number | null, height: number | null) {
		let axes = this.layoutAxes
		width = axes & LayoutAxis.Width ? width : null
		height = axes & LayoutAxis.Height ? height : null

		if (this.allocatedWidth !== width || this.allocatedHeight !== height) {
			this.allocatedWidth = width
			this.allocatedHeight = height
			this.invalidateArrangement()
		}
	}

	/** Preferred size range used by allocating parents. */
	get intrinsicSizes(): IntrinsicSizes {
		return this.intrinsic ??= this.measureIntrinsic()
	}

	/** A fixed element has a single possible size. */
	protected measureIntrinsic(): IntrinsicSizes {
		let box = this.measuredBox
		let width = box?.width ?? 0
		let height = box?.height ?? 0

		return {
			minWidth: width,
			maxWidth: width,
			minHeight: height,
			maxHeight: height,
		}
	}

	/** Query geometry without committing offsets, child sizes or renderer-visible data. */
	measureFor(limits: Partial<IntrinsicSizes>): Readonly<Box> | null {
		let constraints = limits instanceof LayoutConstraints
			? limits
			: new LayoutConstraints(limits.minWidth, limits.maxWidth, limits.minHeight, limits.maxHeight)

		if (!this.query?.limits.equals(constraints)) {
			let box = this.measureConstrained(constraints)
			this.query = {limits: constraints, box}
		}

		return this.query.box
	}

	/** A fixed element ignores offers of extra space. */
	protected measureConstrained(_constraints: LayoutConstraints): Box | null {
		return this.measuredBox?.clone() ?? null
	}

	/** Resolved local footprint, excluding overflow from child elements. */
	get layoutBox(): Readonly<Box> | null {
		return this.bounds
	}

	/** Natural local bounds, before the parent assigns placement. */
	get measuredBox(): Readonly<Box> | null {
		if (this.measured === undefined) {
			this.$measure()
		}

		return this.measured ?? null
	}

	/** Final local bounds, including child offsets. */
	get localBox(): Readonly<Box> | null {
		return this.bounds
	}

	/** Matrix mapping this node's local coordinates into the scene. */
	get worldTransform(): Readonly<Matrix> {
		return this.world
	}

	/** Bounding box in scene coordinates. */
	get worldBox(): Box | null {
		return this.bounds && this.world.transformBox(this.bounds)
	}

	/** Effective visibility after applying all ancestors. */
	get worldVisible() {
		return this.shown
	}

	/** Opacity multiplied through the parent chain. */
	get worldOpacity() {
		return this.combinedAlpha
	}

	/** Pending flags, or the flags being consumed during a renderer callback. */
	get dirty(): PaintDirty {
		return this.scene?.dirtyNodes.get(this) ?? PaintDirty.None
	}

	/** Accumulate changes for this connection. Mounting always invalidates all inputs. */
	invalidate(flags: PaintDirty) {
		if (flags !== PaintDirty.None) {
			if (this.scene) {
				this.scene.$updater.invalidate(this, flags)
			}
			else if (flags & (PaintDirty.Structure | PaintDirty.Geometry | PaintDirty.Layout)) {
				for (let node: PaintElement | null = this; node; node = node.parent) {
					node.$invalidateMeasurement()
				}
			}
		}
	}

	/** @internal Forget queries as soon as their inputs change, including detached edits. */
	$invalidateMeasurement() {
		this.measured = undefined
		this.intrinsic = undefined
		this.query = undefined
	}

	/** Request a placement pass without remeasuring the branch. */
	invalidateArrangement() {
		this.scene?.$updater.arrange(this)
	}

	/** Request measurement and placement before the next paint. */
	invalidateLayout() {
		this.invalidate(PaintDirty.Layout)
	}

	/** Request a paint without another measurement. */
	invalidatePaint() {
		this.invalidate(PaintDirty.Style)
	}

	/** @internal Children have already computed their natural sizes. */
	$measure() {
		this.measured = this.measure()
	}

	/** Subclasses provide intrinsic bounds in local coordinates. */
	protected measure(): Box | null {
		return null
	}

	/** @internal Resolve the committed footprint independently of speculative queries. */
	$updateBounds() {
		if (this.allocatedWidth === null && this.allocatedHeight === null) {
			this.bounds = this.measured ?? null
		}
		else {
			let limits = LayoutConstraints.exact(this.allocatedWidth, this.allocatedHeight)
			this.bounds = this.measureFor(limits)?.clone() ?? null
		}
	}

	/** @internal Compose after the parent's world properties have settled. */
	$updateWorld(flags: PaintDirty) {
		if (flags & PaintDirty.Transform) {
			let transform = this.$placedTransform()
			this.world = this.parent ? this.parent.world.multiply(transform) : transform
		}

		if (flags & PaintDirty.Visibility) {
			this.shown = this.visible && (this.parent?.shown ?? true)
		}

		if (flags & PaintDirty.Opacity) {
			this.combinedAlpha = (this.parent?.combinedAlpha ?? 1) * this.$effectiveOpacity
		}
	}

	/** @internal Translate in parent space so local scaling cannot scale the layout offset. */
	$placedTransform() {
		let shift = this._layout?.shift
		
		let state = this.transitionState
		let matrix = state?.transform ? this.localTransform.multiply(state.transform) : this.localTransform

		return matrix.translate(
			this._layoutOffset.x + (shift?.x ?? 0) + (state?.x ?? 0),
			this._layoutOffset.y + (shift?.y ?? 0) + (state?.y ?? 0)
		)
	}
}


applyMixins(PaintElement, PaintNode)
