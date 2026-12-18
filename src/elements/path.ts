import {ObjectUtils} from 'ff-kit'
import {CurvePath, CurvePathGroup, PathReshapeOptions, reshapeCurvePath} from '../geometry'
import {PaintSource, Shape, ShapePath} from './shapes/shape'


/** A retained curve or compound path. Each subpath is reshaped independently. */
export class Path extends Shape {

	/** Authored curves remain unchanged by shaping and renderer sampling. */
	private source: ShapePath

	/** Snapshot of the shaping inputs. */
	private options: PathReshapeOptions | null = null

	/** Tapered outlines depend on the sampling scale of each target. */
	private outlines = new Map<number, ShapePath>()

	constructor(path: ShapePath = null, fill: PaintSource = 'black') {
		super(fill)
		this.source = path
	}

	/** Replace the source or call invalidateGeometry after editing it in place. */
	get path() {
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
		super.invalidateGeometry()
	}

	/** Stroke styling leaves the centerline unchanged. */
	protected override strokeChanged() {
		this.outlines.clear()
		super.strokeChanged()
	}

	/** The continuous path used for layout and positioning. */
	get reshapedPath() {
		return this.getPath()
	}

	/** Extract and smooth once for all views. */
	protected override createPath() {
		let {partial, smooth} = this.options ?? {}
		if (!partial && !smooth) {
			return this.path
		}

		return mapPaths(this.path, path => reshapeCurvePath(path, 1, {}, {partial, smooth}).continuous)
	}

	/** Measure centerline geometry independently of the renderer's zoom. */
	protected override measure() {
		return pathBounds(this.reshapedPath)
	}

	/** Default rendering at unit scale. Tapered outlines use the stroke paint as a fill. */
	get renderPath() {
		return this.getRenderPath(1)
	}

	/** Retain recent scales without accumulating every step of a zoom animation. */
	getRenderPath(viewScaling: number): ShapePath {
		let gradientStroking = this.options?.gradientStroking
		if (!gradientStroking || !this.reshapedPath) {
			return this.reshapedPath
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

		let result = mapPaths(this.reshapedPath, path => {
			return reshapeCurvePath(path, viewScaling, style, {gradientStroking}).result
		})

		if (this.outlines.size >= 4) {
			this.outlines.delete(this.outlines.keys().next().value!)
		}

		this.outlines.set(viewScaling, result)
		return result
	}

	/** Variable strokes already provide the final outline. */
	override get paintedBox() {
		return this.getRenderBounds(1)
	}

	/** Use the actual sampled outline for a specific renderer. */
	getRenderBounds(viewScaling: number) {
		return this.options?.gradientStroking ? pathBounds(this.getRenderPath(viewScaling)) : super.paintedBox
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
function pathBounds(path: ShapePath) {
	return path instanceof CurvePath ? path.getBox()?.clone() ?? null : path?.getBoundingBox() ?? null
}
