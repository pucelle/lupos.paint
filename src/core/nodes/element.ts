import {disconnect as disconnectGestures} from '../../events/gesture-events'
import type {PaintHitTestMode, PaintInteractEvents} from '../../events'
import {PaintElementFlags, PaintElementType} from '../paint-types'
import type {Circle, Ellipse, Image, Path, Rect, Shape, TextBlock} from '../../elements'
import {cancelTransitions} from '../../transitions/removal'
import {PaintTransitionState, TransitionFrame} from '../../transitions/transition-state'
import {applyMixins, Box, Coord, Matrix, MatrixLike, ObjectUtils, Point} from 'ff-kit'
import {EventFirer, hasSubscribers, runUntracked, trackGetOne, trackSetOne} from 'lupos'
import type {ClipPath} from '../../elements/clip-path'
import type {Mask} from '../../elements/mask'
import {LayoutOptions, snapshotLayoutOptions} from '../layout-options'
import {IntrinsicSizes, LayoutAxis, LayoutConstraints} from '../layout-types'
import {INHERITED, MEASUREMENT_INPUTS, PaintDirty} from '../dirty'
import {PaintResource} from '../resource'
import {PaintNode, PaintNodeType} from './node'
import {isTranslation, relativeTransform} from './relative-transform'
import {NotificationKey} from '../notification-keys'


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
export interface PaintElement<E = {}> extends PaintNode {

	/** @internal Default click action after propagation. */
	$handleDefaultClick?(event: import('../../events').PaintElementEvent): void
}


/** An element participates in measurement, placement and scene presentation. */
export abstract class PaintElement<E = {}> extends EventFirer<PaintElementEvents<E>> {

	/** Store renderer constants once per prototype and inherit parent categories. */
	protected static defineElementType(type: PaintElementType, flag = PaintElementFlags.None) {
		Object.defineProperty(this.prototype, 'elementType', {value: type})

		if (flag) {
			let value = this.prototype.elementFlags | flag
			Object.defineProperty(this.prototype, 'elementFlags', {value})
		}
	}

	/** Built-in representation used for exact renderer dispatch. */
	get elementType(): PaintElementType {
		return PaintElementType.None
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
	get $effectiveOpacity(): number {
		return this.alpha * (this.transitionState?.opacity ?? 1)
	}

	/** Currently visible path fraction. */
	protected get transitionReveal(): number {
		return this.transitionState?.reveal ?? 1
	}

	/** @internal Allocated only when the element references a resource. */
	$resources: Map<string, PaintResource> | null = null

	constructor() {
		super()
		this.initNode()
	}

	/** Newly mounted elements need their initial geometry and inherited properties. */
	protected onAttach() {

		// A pattern can remove the element while its resources are being registered.
		if (this.$resources) {
			let scene = this.scene

			for (let resource of this.$resources.values()) {
				resource.$use(this)

				if (this.scene !== scene) {
					return
				}
			}
		}

		if (this.parent) {
			this.invalidate(PaintDirty.All)
		}
	}

	/** Stop pending work while the old scene is still available. */
	protected onDetach() {
		disconnectGestures(this)
		this.queuedInputs = PaintDirty.None
		this.transitionState = undefined

		if (this.$resources) {
			for (let resource of this.$resources.values()) {
				resource.$release(this)
			}
		}

		cancelTransitions(this)
		this.scene!.$detach(this)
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
		runUntracked(() => {
			let previous = this.$resources?.get(key)
			if (resource) {
				PaintResource.$checkForCycles(this, resource)
				this.$resources ??= new Map()
				this.$resources.set(key, resource)
			}
			else {
				this.$resources?.delete(key)
			}

			if (this.scene) {
				previous?.$release(this)
				resource?.$use(this)
			}
		})
	}

	/** Authored transform, independent of placement by a layout. */
	private localTransform = Matrix.i()

	/** Translation assigned by the current parent. */
	private _layoutOffset = new Point()

	/** Local alpha multiplier. */
	private alpha = 1

	/** Replace the local transform to schedule a new measurement. */
	get transform(): Readonly<Matrix> {
		trackGetOne(this, NotificationKey.Transform)
		return this.localTransform
	}

	set transform(value: MatrixLike) {
		if (!this.localTransform.equals(value)) {
			this.commitTransform(Matrix.fromMatrixLike(value), Matrix.sameLinearPart(this.localTransform, value))
		}
	}

	/** Replace the parent-space translation, retaining scale, rotation and skew. */
	setTranslation(x: number, y: number) {
		let {a, b, c, d, e, f} = this.localTransform

		if (x !== e || y !== f) {
			this.commitTransform(new Matrix(a, b, c, d, x, y), true)
		}
	}

	/** Publish an owned snapshot and invalidate the parent's footprint once. */
	private commitTransform(value: Matrix, translated: boolean) {
		this.localTransform = value
		trackSetOne(this, NotificationKey.Transform)
		this.invalidate(PaintDirty.Transform)
		runUntracked(() => this.parent?.$childTransformChanged(this, translated))
	}

	/** Hide painting of this subtree without changing its layout. */
	private _visible: boolean = true

	get visible(): boolean {
		trackGetOne(this, NotificationKey.Visible)
		return this._visible
	}

	set visible(value: boolean) {
		if (this._visible !== value) {
			this._visible = value
			trackSetOne(this, NotificationKey.Visible)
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

	get hitTestMode(): PaintHitTestMode {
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
	get opacity(): number {
		trackGetOne(this, NotificationKey.Opacity)
		return this.alpha
	}

	set opacity(value: number) {
		if (value !== this.alpha) {
			this.alpha = value
			trackSetOne(this, NotificationKey.Opacity)
			this.invalidate(PaintDirty.Opacity)
		}
	}

	/** Direct geometry and layout requests already queued for the next measurement. */
	private queuedInputs = PaintDirty.None

	/** @internal Whether placement can reuse the measured extent and authored transform. */
	get $matchesMeasurement(): boolean {
		let measured = this.measured

		return (measured === this.bounds || !!measured && !!this.bounds && measured.equals(this.bounds))
			&& this.bounds === this.$targetLocalBox
			&& this.allocatedWidth === null && this.allocatedHeight === null
			&& !this._layoutOffset.x && !this._layoutOffset.y && !this._layout?.shift
			&& !this.$hasMotion && !this.clipPath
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

	/** Queue a committed change, or notify directly when no scene owns the node. */
	protected geometryChanged(key: NotificationKey, previous: unknown) {
		let scene = this.scene
		if (scene) {
			if (hasSubscribers(this, key)) {
				scene.$updater.geometry.record(this, key, previous)
			}
		}
		else {
			trackSetOne(this, key)
		}
	}

	/** Reuse equal bounds across speculative measurements and repeated arrangements. */
	protected setBounds(value: Box | null) {
		if (this.bounds === value || this.bounds && value && this.bounds.equals(value)) {
			return
		}

		this.geometryChanged(NotificationKey.LocalBox, this.bounds)
		this.bounds = value
	}

	/** Bounds including the final placements of children. */
	protected bounds: Box | null = null

	/** Parent-facing layout configuration, compared by value for template updates. */
	get layout(): Readonly<LayoutOptions> | null {
		trackGetOne(this, NotificationKey.Layout)
		return this._layout
	}

	set layout(value: LayoutOptions | null) {
		let previous = this._layout

		if (!ObjectUtils.deepEqual(previous, value)) {
			this._layout = snapshotLayoutOptions(value)
			trackSetOne(this, NotificationKey.Layout)

			let before = previous?.shift
			let after = this._layout?.shift
			if ((before?.x ?? 0) !== (after?.x ?? 0) || (before?.y ?? 0) !== (after?.y ?? 0)) {
				this.invalidate(PaintDirty.Transform)
			}

			runUntracked(() => this.parent?.$layoutOptionsChanged(this, previous, this._layout))
		}
	}

	/** @internal Clear only state assigned by the previous parent. */
	$resetLayout() {
		if (this._layoutOffset.x || this._layoutOffset.y) {
			this.geometryChanged(NotificationKey.LayoutOffset, this._layoutOffset)
			this._layoutOffset = new Point()
		}

		this.allocatedWidth = null
		this.allocatedHeight = null
		this.query = undefined
	}

	/** Placement relative to the parent, applied after the authored transform. */
	get layoutOffset(): Readonly<Point> {
		trackGetOne(this, NotificationKey.LayoutOffset)
		return this._layoutOffset
	}

	/** @internal Place this child without overwriting its own transform or intrinsic size. */
	$setLayoutOffset(x: number, y: number) {
		if (this._layoutOffset.x !== x || this._layoutOffset.y !== y) {
			this.geometryChanged(NotificationKey.LayoutOffset, this._layoutOffset)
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

	/**
	 * Clears cached measurements and invalidates the parent block.
	 * Returns `false` if a queued ancestor still has no cached measurements.
	 * @internal
	 */
	$invalidateMeasurement(alreadyQueued = false, placed = false): boolean {
		if (alreadyQueued && this.measured === undefined && !this.intrinsic && !this.query) {
			return false
		}

		this.parent?.$invalidateChildBlock(this, true, placed)
		this.measured = undefined
		this.intrinsic = undefined
		this.query = undefined

		return true
	}

	/** @internal Children have already computed their natural sizes. */
	$measure() {
		this.queuedInputs = PaintDirty.None
		this.measured = runUntracked(() => this.measure())
	}

	/** Subclasses provide intrinsic bounds in local coordinates. */
	protected measure(): Box | null {
		return null
	}

	/** @internal Resolve the committed footprint independently of speculative queries. */
	$updateBounds() {
		if (this.allocatedWidth === null && this.allocatedHeight === null) {
			this.setBounds(this.measured ?? null)
		}
		else {
			let limits = LayoutConstraints.exact(this.allocatedWidth, this.allocatedHeight)
			this.setBounds(this.measureFor(limits)?.clone() ?? null)
		}
	}

	/** Preferred size range used by allocating parents. */
	get intrinsicSizes(): IntrinsicSizes {
		return this.intrinsic ??= runUntracked(() => this.measureIntrinsic())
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
			let box = runUntracked(() => this.measureConstrained(constraints))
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
		return this.localBox
	}

	/** Natural local bounds, before the parent assigns placement. */
	get measuredBox(): Readonly<Box> | null {
		if (this.measured === undefined) {
			this.$measure()
		}

		return this.measured ?? null
	}

	/** @internal Committed geometry used by the placement pass. */
	get $localBox(): Readonly<Box> | null {
		return this.bounds
	}

	/** @internal Only groups may have a separate settled extent. */
	get $targetLocalBox(): Readonly<Box> | null {
		return this.bounds
	}

	/** @internal Natural measurement excludes offsets and transition effects. */
	get $authoredTransform(): Readonly<Matrix> {
		return this.localTransform
	}

	/** Final local bounds, including child offsets. */
	get localBox(): Readonly<Box> | null {
		trackGetOne(this, NotificationKey.LocalBox)
		return this.bounds
	}

	/** Composed transform from local coordinates to scene coordinates. */
	private world: Readonly<Matrix> = Matrix.i()

	/** Shared with world whenever temporary transforms are absent. */
	private targetWorld = this.world

	/** Effective opacity including ancestors. */
	private combinedAlpha = 1

	/** Combined visibility does not affect the layout box. */
	private shown = true

	/** @internal Compose after the parent's world properties have settled. */
	$updateWorld(flags: PaintDirty) {
		if (flags & PaintDirty.Transform) {
			let parent = this.parent
			let target = composeWorld(parent?.targetWorld, this.$boundsTransform(true))

			let separate = this.$hasMotion || parent && parent.world !== parent.targetWorld

			// Both sets of observers need notification even though the transforms share a value.
			if (this.scene && !separate && this.world === this.targetWorld) {
				if (!this.world.equals(target)) {
					this.geometryChanged(NotificationKey.TargetWorldTransform, this.targetWorld)
					this.geometryChanged(NotificationKey.WorldTransform, this.world)
					this.world = this.targetWorld = target
				}
			}
			else {
				if (!this.targetWorld.equals(target)) {
					this.geometryChanged(NotificationKey.TargetWorldTransform, this.targetWorld)
					this.targetWorld = target
				}

				let world = separate ? composeWorld(parent?.world, this.$boundsTransform()) : this.targetWorld
				if (!this.world.equals(world)) {
					this.geometryChanged(NotificationKey.WorldTransform, this.world)
					this.world = world
				}
			}
		}

		if (flags & PaintDirty.Visibility) {
			let shown = this.visible && (this.parent?.shown ?? true)
			if (shown !== this.shown) {
				this.geometryChanged(NotificationKey.WorldVisible, this.shown)
				this.shown = shown
			}
		}

		if (flags & PaintDirty.Opacity) {
			let opacity = (this.parent?.combinedAlpha ?? 1) * this.$effectiveOpacity
			if (opacity !== this.combinedAlpha) {
				this.geometryChanged(NotificationKey.WorldOpacity, this.combinedAlpha)
				this.combinedAlpha = opacity
			}
		}
	}

	/** @internal Only spatial effects can change an ancestor's target bounds. */
	get $hasMotion(): boolean {
		let state = this.transitionState
		return !!(state?.transform || state?.x || state?.y)
	}

	/** @internal Bounds can borrow the authored matrix when no extra placement is needed. */
	$boundsTransform(target = false): Readonly<Matrix> {
		if (this._layoutOffset.x || this._layoutOffset.y || this._layout?.shift || !target && this.$hasMotion) {
			return this.$placedTransform(target)
		}

		return this.localTransform
	}

	/** @internal Translate in parent space so local scaling cannot scale the layout offset. */
	$placedTransform(target = false): Matrix {
		let shift = this._layout?.shift
		let state = target ? undefined : this.transitionState
		let matrix = state?.transform ? this.localTransform.multiply(state.transform) : this.localTransform

		return matrix.translate(
			this._layoutOffset.x + (shift?.x ?? 0) + (state?.x ?? 0),
			this._layoutOffset.y + (shift?.y ?? 0) + (state?.y ?? 0)
		)
	}

	/** Matrix mapping this node's local coordinates into the scene. */
	get worldTransform(): Readonly<Matrix> {
		trackGetOne(this, NotificationKey.WorldTransform)
		return this.world
	}

	/** Inverse of the last presented world transform, or null for a collapsed axis. */
	get sceneToLocalTransform(): Matrix | null {
		return this.worldTransform.tryInverse()
	}

	/** Map a local point into the scene. */
	localToScene(point: Coord): Point {
		return this.worldTransform.transformPoint(point)
	}

	/** A collapsed element has no unique local position. */
	sceneToLocal(point: Coord): Point | null {
		return this.sceneToLocalTransform?.transformPoint(point) ?? null
	}

	/**
	 * Returns the transform from this element to another in the same scene or detached tree,
	 * or `null` if no mapping exists.
	 */
	getTransformRelativeTo(other: PaintElement): Matrix | null {
		return relativeTransform(this, other)
	}

	/** Enclose the original local corners only once, even for rotated ancestors. */
	getBoxRelativeTo(other: PaintElement): Box | null {
		let box = this.localBox
		return box && relativeTransform(this, other, false, box)
	}

	/** Bounding box in scene coordinates. */
	get worldBox(): Box | null {
		let box = this.localBox
		return box && this.worldTransform.transformBox(box)
	}

	/** Local bounds excluding temporary child transformations. */
	get targetLocalBox(): Readonly<Box> | null {
		return this.localBox
	}

	/** Settled layout placement including ancestors, independent of playback. */
	get targetWorldTransform(): Readonly<Matrix> {
		trackGetOne(this, NotificationKey.TargetWorldTransform)
		return this.targetWorld
	}

	/** Inverse of the settled placement, unavailable on a collapsed axis. */
	get targetSceneToLocalTransform(): Matrix | null {
		return this.targetWorldTransform.tryInverse()
	}

	/** Scene bounds without temporary movement. */
	get targetWorldBox(): Box | null {
		let box = this.targetLocalBox
		return box && this.targetWorldTransform.transformBox(box)
	}

	/** Map settled geometry into the destination's settled coordinate system. */
	getTargetTransformRelativeTo(other: PaintElement): Matrix | null {
		return relativeTransform(this, other, true)
	}

	/** Enclose the original corners after applying the relative target transform. */
	getTargetBoxRelativeTo(other: PaintElement): Box | null {
		let box = this.targetLocalBox
		return box && relativeTransform(this, other, true, box)
	}

	/** Effective visibility after applying all ancestors. */
	get worldVisible(): boolean {
		trackGetOne(this, NotificationKey.WorldVisible)
		return this.shown
	}

	/** Opacity multiplied through the parent chain. */
	get worldOpacity(): number {
		trackGetOne(this, NotificationKey.WorldOpacity)
		return this.combinedAlpha
	}

	/** Pending flags, or the flags being consumed during a renderer callback. */
	get dirty(): PaintDirty {
		return this.scene?.dirtyNodes.get(this) ?? PaintDirty.None
	}

	/**
	 * The revision of the local transform, opacity, and visibility.
	 * Inherited changes leave it unchanged.
	 * @internal
	 */
	$localRevision = 0

	/**
	 * Marks the specified inputs as changed for this attachment.
	 * Attaching the element invalidates all inputs.
	 */
	invalidate(flags: PaintDirty) {
		if (flags & INHERITED) {
			this.$localRevision++
		}

		if (flags & MEASUREMENT_INPUTS) {
			runUntracked(() => this.invalidateMeasurementInputs(flags))
		}
		else if (flags) {
			this.scene?.$updater.invalidate(this, flags)
		}
	}

	/** Synchronous measurement clears queuedInputs. Intrinsic and constrained queries can refill independently. */
	protected get pendingMeasurementInputs(): PaintDirty {
		return this.queuedInputs && !this.intrinsic && !this.query && this.scene?.$updater.pending
			? this.queuedInputs
			: PaintDirty.None
	}

	/** Invalidates measurements without subscribing the writer to layout decisions. */
	private invalidateMeasurementInputs(flags: PaintDirty) {
		let updater = this.scene?.$updater
		if (updater) {

			// Speculative queries can refill caches between two writes in the same batch.
			let inputs = flags & (PaintDirty.Geometry | PaintDirty.Layout)
			if (inputs) {
				flags &= ~this.pendingMeasurementInputs
				this.queuedInputs |= inputs
			}

			if (flags) {
				updater.invalidate(this, flags)
			}
		}
		else {
			for (let node: PaintElement | null = this; node; node = node.parent) {
				node.$invalidateMeasurement()
			}
		}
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
}


applyMixins(PaintElement, PaintNode)


/** Published matrices are immutable snapshots. Never multiply into a borrowed operand. */
function composeWorld(parent: Readonly<Matrix> | undefined, local: Readonly<Matrix>): Readonly<Matrix> {
	if (!parent || parent.isI()) {
		return local
	}

	if (local.isI()) {
		return parent
	}

	if (isTranslation(parent) && isTranslation(local)) {
		return new Matrix(1, 0, 0, 1, parent.e + local.e, parent.f + local.f)
	}

	return parent.multiply(local)
}
