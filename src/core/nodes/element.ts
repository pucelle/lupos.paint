import {applyMixins, Box, Matrix, MatrixLike, Point} from 'ff-kit'
import {EventFirer} from 'lupos'
import type {ClipPath} from '../../elements/clip-path'
import type {Mask} from '../../elements/mask'
import {PaintDirty} from '../dirty'
import {checkResourceCycle, PaintResource} from '../resource'
import {PaintNode, PaintNodeType} from './node'


/** Share the structural operations of PaintNode with comments. */
export interface PaintElement<E = any> extends PaintNode {}


/** An element participates in measurement, placement and scene presentation. */
export abstract class PaintElement<E = any> extends EventFirer<E> {

	/** Groups and components override the default element kind. */
	get nodeType(): PaintNodeType.Element | PaintNodeType.Group | PaintNodeType.Component {
		return PaintNodeType.Element
	}

	/** Authored transform, independent of placement by a layout. */
	private localTransform = Matrix.i()

	/** Translation assigned by the current parent. */
	private offset = new Point()

	/** Local alpha multiplier. */
	private alpha = 1

	/** Intrinsic bounds measured before arrangement. */
	private measured: Box | null = null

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
	protected onAttach() {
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
		if (this.$resources) {
			for (let resource of this.$resources.values()) {
				resource.$release(this)
			}
		}

		this.scene!.updater.detach(this)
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

	/** @internal A new parent assigns its own placement during layout. */
	$resetLayoutOffset() {
		this.offset = new Point()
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
			this.invalidatePaint()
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
			this.invalidatePaint()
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
		return this.offset
	}

	/** Place this child without overwriting its own transform or intrinsic size. */
	setLayoutOffset(x: number, y: number) {
		if (this.offset.x !== x || this.offset.y !== y) {
			this.offset = new Point(x, y)
			this.invalidate(PaintDirty.Transform)
		}
	}

	/** A parent may constrain a resizable child during arrangement. Fixed graphics ignore it. */
	setLayoutSize(_width: number | null, _height: number | null) {}

	/** Natural local bounds, before the parent assigns placement. */
	get measuredBox(): Readonly<Box> | null {
		return this.measured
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
			this.scene?.updater.invalidate(this, flags)
		}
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

	/** @internal A leaf's final local bounds equal its natural bounds. */
	$updateBounds() {
		this.bounds = this.measured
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
			this.combinedAlpha = (this.parent?.combinedAlpha ?? 1) * this.alpha
		}
	}

	/** @internal Translate in parent space so local scaling cannot scale the layout offset. */
	$placedTransform() {
		return this.localTransform.translate(this.offset.x, this.offset.y)
	}
}


applyMixins(PaintElement, PaintNode)
