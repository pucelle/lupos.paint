import {trackGetOne, runUntracked} from 'lupos'
import {PaintElementFlags, PaintElementType} from '../../core/paint-types'
import {type Box, ObjectUtils} from 'ff-kit'
import {PaintDirty, PaintGraphic} from '../../core'
import type {CurvePath, CurvePathGroup} from '../../geometry'
import type {LinearGradient} from '../linear-gradient'
import type {RadialGradient} from '../radial-gradient'
import type {Pattern} from '../pattern'
import {NotificationKey} from '../../core/notification-keys'


/** Null disables a fill or stroke. Resources can be shared by several consumers. */
export type PaintSource = string | LinearGradient | RadialGradient | Pattern | null

/** Geometry a renderer can consume without serializing the shape. */
export type ShapePath = CurvePath | CurvePathGroup | null


/** Vector graphic with shared styling and lazily constructed geometry. */
export abstract class Shape<P extends ShapePath = ShapePath> extends PaintGraphic {

	static {
		this.defineElementType(PaintElementType.None, PaintElementFlags.Shape)
	}

	/** Generated only on demand, shared by renderers. */
	private geometry: P | undefined

	/** Interior paint and optional outline paint. */
	private interior: PaintSource = null
	private outline: PaintSource = null

	constructor(fill: PaintSource = 'black') {
		super()
		this.fill = fill
	}

	/** Returns whether the stroke renders as a filled outline with variable width. */
	isTapered(): boolean {
		return this.isPath() && !!this.reshape?.gradientStroking
	}

	/** Interior paint. */
	get fill(): PaintSource {
		return this.interior
	}

	set fill(value: PaintSource) {
		if (this.interior !== value) {
			this.setResource('fill', typeof value === 'string' ? null : value)
			this.interior = value
			this.invalidatePaint()
		}
	}

	/** Stroke paint. */
	get stroke(): PaintSource {
		return this.outline
	}

	set stroke(value: PaintSource) {
		if (this.outline !== value) {
			this.setResource('stroke', typeof value === 'string' ? null : value)
			this.outline = value
			this.invalidatePaint()
		}
	}

	/** Alpha applied to the interior. */
	private _fillOpacity: number = 1

	get fillOpacity(): number {
		return this._fillOpacity
	}

	set fillOpacity(value: number) {
		if (this._fillOpacity !== value) {
			this._fillOpacity = value
			this.invalidatePaint()
		}
	}

	/** Rule for intersecting subpaths. */
	private _fillRule: 'nonzero' | 'evenodd' = 'nonzero'

	get fillRule(): 'nonzero' | 'evenodd' {
		return this._fillRule
	}

	set fillRule(value: 'nonzero' | 'evenodd') {
		if (this._fillRule !== value) {
			this._fillRule = value
			this.invalidatePaint()
		}
	}

	/** Alpha applied to the outline. */
	private _strokeOpacity: number = 1

	get strokeOpacity(): number {
		return this._strokeOpacity
	}

	set strokeOpacity(value: number) {
		if (this._strokeOpacity !== value) {
			this._strokeOpacity = value
			this.invalidatePaint()
		}
	}

	/** Width of the centered stroke in local units. */
	private _strokeWidth: number = 1

	get strokeWidth(): number {
		return this._strokeWidth
	}

	set strokeWidth(value: number) {
		if (this._strokeWidth !== value) {
			this._strokeWidth = value
			this.invalidatePaint()
		}
	}

	/** Shape of open stroke ends. */
	private _strokeLineCap: 'butt' | 'round' | 'square' = 'butt'

	get strokeLineCap(): 'butt' | 'round' | 'square' {
		return this._strokeLineCap
	}

	set strokeLineCap(value: 'butt' | 'round' | 'square') {
		if (this._strokeLineCap !== value) {
			this._strokeLineCap = value
			this.strokeChanged()
		}
	}

	/** Join between adjacent stroke segments. */
	private _strokeLineJoin: 'bevel' | 'round' | 'miter' = 'miter'

	get strokeLineJoin(): 'bevel' | 'round' | 'miter' {
		return this._strokeLineJoin
	}

	set strokeLineJoin(value: 'bevel' | 'round' | 'miter') {
		if (this._strokeLineJoin !== value) {
			this._strokeLineJoin = value
			this.strokeChanged()
		}
	}

	/** Maximum miter length relative to stroke width. */
	private _strokeMiterLimit: number = 10

	get strokeMiterLimit(): number {
		return this._strokeMiterLimit
	}

	set strokeMiterLimit(value: number) {
		if (this._strokeMiterLimit !== value) {
			this._strokeMiterLimit = value
			this.strokeChanged()
		}
	}

	/** Distance into the repeating dash pattern. */
	private _strokeDashOffset: number = 0

	get strokeDashOffset(): number {
		return this._strokeDashOffset
	}

	set strokeDashOffset(value: number) {
		if (this._strokeDashOffset !== value) {
			this._strokeDashOffset = value
			this.strokeChanged()
		}
	}

	/** Snapshot the pattern so changes cannot bypass invalidation. */
	private dashes: readonly number[] = []

	get strokeDashArray(): readonly number[] {
		return this.dashes
	}

	set strokeDashArray(value: readonly number[]) {
		if (value.some(length => !Number.isFinite(length) || length < 0)) {
			throw new RangeError('Dash lengths must be finite and nonnegative.')
		}

		let pattern = value.some(length => length > 0) ? value : []
		if (!ObjectUtils.deepEqual(this.dashes, pattern)) {
			this.dashes = Object.freeze([...pattern])
			this.strokeChanged()
		}
	}

	/** Tapered paths also rebuild their generated stroke outline. */
	protected strokeChanged() {
		this.invalidatePaint()
	}

	/** Mutable paths and primitive parameters share a logical geometry dependency. */
	private $geometryRevision = 0

	/** A generated path may retain its identity after an explicit in-place edit. */
	protected trackGeometry() {
		trackGetOne(this, NotificationKey.GeometryRevision)
	}

	/** Clear the path for logical changes only. Renderer-specific sampling is independent. */
	private resetGeometry() {
		this.geometry = undefined
		this.advanceGeometry()
	}

	/** Record every authored edit, even when no intermediate path was generated. */
	protected advanceGeometry() {
		let previous = this.$geometryRevision++
		this.geometryChanged(NotificationKey.GeometryRevision, previous)
	}

	/** Geometry changes invalidate measurement and any derived paths. */
	invalidateGeometry() {
		this.resetGeometry()
		this.invalidate(PaintDirty.Geometry)
	}

	/** Drop the rendered path while preserving the natural measurement. */
	protected invalidateRenderGeometry() {
		this.resetGeometry()
		this.invalidate(PaintDirty.RenderGeometry)
	}

	/** A renderer may draw a primitive directly and never request a curve path. */
	getPath(): P {
		this.trackGeometry()
		if (this.geometry === undefined) {
			this.geometry = runUntracked(() => this.createPath())
		}

		return this.geometry
	}

	/** Construct geometry in local coordinates. */
	protected abstract createPath(): P

	/** Basic centered stroke extent, independent of layout. */
	override get paintedBox(): Readonly<Box> | null {
		let box = this.localBox
		
		return box && this.stroke !== null
			? box.expand(this.strokeWidth / 2)
			: box
	}
}
