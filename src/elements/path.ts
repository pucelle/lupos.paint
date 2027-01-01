import {PaintElementFlags, PaintElementType} from '../core/paint-types'
import {type Box, ObjectUtils} from 'ff-kit'
import {CurvePath, CurvePathGroup, type PathReshapeOptions} from '../geometry'
import {PaintSource, Shape, ShapePath} from './shapes/shape'


/** The maximum length and width of a dashed tip omitted at the current scale, in pixels. */
const DASH_TIP_TOLERANCE = 0.01


/** A retained curve or compound path. Each subpath is reshaped independently. */
export class Path extends Shape {

	static {
		this.defineElementType(PaintElementType.Path, PaintElementFlags.Path)
	}

	/** Authored curves remain unchanged by shaping and renderer sampling. */
	private source: ShapePath

	/** Snapshot of the shaping inputs. */
	private options: PathReshapeOptions | null = null

	/** Cache the temporary centerline independently from the measurement path. */
	private rendered?: ShapePath
	private revealed = 1

	/** Tapered outlines depend on the sampling scale of each target. */
	private outlines = new Map<number, ShapePath>()

	constructor(path: ShapePath = null, fill: PaintSource = 'black') {
		super(fill)
		this.source = path
	}

	/** Replace the source or call invalidateGeometry after editing it in place. */
	get path(): ShapePath {
		this.trackGeometry()
		return this.source
	}

	set path(value: ShapePath) {
		if (value !== this.source) {
			this.source = value
			this.invalidateGeometry()
		}
	}

	/** Partial extraction precedes smoothing and variable-width stroking. */
	get reshape(): Readonly<PathReshapeOptions> | null {
		this.trackGeometry()
		return this.options
	}

	set reshape(value: PathReshapeOptions | null) {
		if (!ObjectUtils.deepEqual(this.options, value)) {
			this.options = structuredClone(value)
			this.invalidateGeometry()
		}
	}

	/** Invalidate both view-independent and scale-specific results. */
	override invalidateGeometry() {
		this.outlines.clear()
		this.rendered = undefined
		super.invalidateGeometry()
	}

	/** Stroke styling leaves the centerline unchanged. */
	protected override strokeChanged() {
		this.outlines.clear()
		super.strokeChanged()
	}

	/** The continuous path used for layout and positioning. */
	get reshapedPath(): ShapePath {
		return this.getPath()
	}

	/** Extract and smooth once for all views. */
	protected override createPath(): ShapePath {
		let {partial, smooth} = this.options ?? {}
		if (!partial && !smooth) {
			return this.path
		}

		return mapPaths(this.path, path => path.reshape({partial, smooth}).continuous)
	}

	/** Measure centerline geometry independently of the renderer's zoom. */
	protected override measure(): Box | null {
		return pathBounds(this.reshapedPath)
	}

	/** Default rendering at unit scale. Tapered outlines use the stroke paint as a fill. */
	get renderPath(): ShapePath {
		return this.getRenderPath(1)
	}

	/** Clip the original interval before smoothing. Keep measurement and authored options intact. */
	private get renderCenterline(): ShapePath {
		let fraction = this.transitionReveal
		if (fraction !== this.revealed) {
			this.revealed = fraction
			this.rendered = undefined
			this.outlines.clear()
		}

		if (fraction >= 1) {
			return this.reshapedPath
		}
		if (fraction <= 0) {
			return null
		}

		if (this.rendered === undefined) {
			let {partial: [start, end] = [0, 1], smooth} = this.options ?? {}
			let partial: [number, number] = [start, start + (end - start) * fraction]
			this.rendered = mapPaths(this.path, path => path.reshape({partial, smooth}).continuous)
		}

		return this.rendered
	}

	/** Retain recent scales without accumulating every step of a zoom animation. */
	getRenderPath(viewScaling: number): ShapePath {
		let gradientStroking = this.options?.gradientStroking
		let centerline = this.renderCenterline
		if (!gradientStroking || !centerline) {
			return centerline
		}

		if (this.outlines.has(viewScaling)) {
			return this.outlines.get(viewScaling)!
		}

		let style = {
			strokeLineCap: this.strokeLineCap,
			strokeLineJoin: this.strokeLineJoin,
			strokeMiterLimit: this.strokeMiterLimit,
			dashArray: this.strokeDashArray.length ? [...this.strokeDashArray] : undefined,
			dashOffset: this.strokeDashOffset,
		}

		let tolerance = style.dashArray && gradientStroking.endWidth === 0 && viewScaling > 0
			? DASH_TIP_TOLERANCE / viewScaling
			: 0

		let result = mapPaths(centerline, path =>
			path.$createOutline(gradientStroking, viewScaling, style, tolerance)
		)

		if (this.outlines.size >= 4) {
			this.outlines.delete(this.outlines.keys().next().value!)
		}

		this.outlines.set(viewScaling, result)
		return result
	}

	/** Variable strokes already provide the final outline. */
	override get paintedBox(): Readonly<Box> | null {
		return this.getRenderBounds(1)
	}

	/** Use the actual sampled outline for a specific renderer. */
	getRenderBounds(viewScaling: number): Readonly<Box> | null {
		if (this.options?.gradientStroking) {
			return pathBounds(this.getRenderPath(viewScaling))
		}

		if (this.transitionReveal === 1) {
			return super.paintedBox
		}

		let box = pathBounds(this.renderCenterline)
		return box && this.stroke !== null ? box.expand(this.strokeWidth / 2) : box
	}
}


/** Apply a single-path operation and flatten any resulting dash groups. */
function mapPaths(source: ShapePath, apply: (path: CurvePath) => CurvePath | CurvePathGroup): ShapePath {
	if (!source || source instanceof CurvePath) {
		return source ? apply(source) : null
	}

	let result = new CurvePathGroup()
	
	for (let path of source.curvePaths) {
		let output = apply(path)
		result.addCurvePaths(output instanceof CurvePath ? [output] : output.curvePaths)
	}

	return result
}


/** A path's cached bounds belong to the path and must stay unmodified. */
function pathBounds(path: ShapePath): Box | null {
	return path instanceof CurvePath ? path.getBox()?.clone() ?? null : path?.getBoundingBox() ?? null
}
