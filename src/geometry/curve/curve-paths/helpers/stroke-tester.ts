import {type Point, Vector} from 'ff-kit'
import {ArcCurve, CubicBezierCurve, Curve, EllipseCurve, LineCurve, QuadraticBezierCurve} from '../../curves'
import {distanceSquared} from '../../curves/helpers/closest-point'
import {DashArrayGenerator} from '../../reshape/helpers/dash-array'
import type {ReshapeStrokeStyleData} from '../../reshape/reshape'
import type {CurvePath} from '../curve-path'


/** Stroke properties in path coordinates. Omit the style for a round distance test. */
export interface StrokeHitOptions extends Pick<ReshapeStrokeStyleData, 'strokeLineCap' | 'strokeLineJoin' | 'strokeMiterLimit'> {

	/** Alternating solid and empty lengths, repeated separately for each subpath. */
	strokeDashArray?: readonly number[]

	/** Distance into the pattern at the start of the subpath. */
	strokeDashOffset?: number
}


/** Keep only the last dash layout. Width, join and cap changes reuse its centerlines. */
interface DashLayout {

	/** Snapshot of the input lengths. */
	pattern: number[]

	/** Starting phase. */
	offset: number

	/** Continuous painted runs, including any join across the closing vertex. */
	runs: CurvePath[]
}


/** Limit retained dash geometry when very short dashes cover a long path. */
const MAX_CACHED_DASHES = 4096


/** Path-dependent data shared by repeated local stroke queries. */
export class StrokeTester {

	/** Original path for arc length and bounding box queries. */
	private path: CurvePath

	/** Ignore redundant line commands when choosing adjacent tangents. */
	private curves: Curve[]

	/** Whether closest points can be determined without sampling. */
	private analytic = true

	/** Only linear segments have the same dash placement as Canvas across render scales. */
	private linear = true

	/** Last split into painted runs. */
	private dashes?: DashLayout

	constructor(path: CurvePath) {
		this.path = path
		this.curves = path.curves

		for (let curve of path.curves) {
			if (curve instanceof LineCurve) {
				if (curve.startPoint.equals(curve.endPoint) && this.curves === path.curves) {
					this.curves = path.curves.filter(c => !(c instanceof LineCurve && c.startPoint.equals(c.endPoint)))
				}
			}
			else {
				this.linear = false
				if (!(curve instanceof ArcCurve
					|| curve instanceof EllipseCurve && curve.radius.x === curve.radius.y
					|| curve instanceof QuadraticBezierCurve
					|| curve instanceof CubicBezierCurve)) {
					this.analytic = false
				}
			}
		}
	}

	/** Delegate sampled curves and ambiguous zero-length dash caps to the renderer. */
	supports(style: StrokeHitOptions): boolean {
		let pattern = style.strokeDashArray
		if (!pattern?.length) {
			return this.analytic
		}

		if (!this.linear || !Number.isFinite(style.strokeDashOffset ?? 0) || pattern.some(value => value <= 0)) {
			return false
		}

		// Avoid materializing a large number of tiny dashes for a single pick.
		let period = pattern.reduce((sum, value) => sum + value, 0)
		return this.path.getLength() / period * pattern.length / 2 <= MAX_CACHED_DASHES
	}

	/** Test the painted centerline with the requested cap and join geometry. */
	contains(point: Point, width: number, style?: StrokeHitOptions): boolean {
		let radius = width / 2
		let cap: StrokeHitOptions['strokeLineCap'] = style ? style.strokeLineCap ?? 'butt' : 'round'
		let join: StrokeHitOptions['strokeLineJoin'] = style ? style.strokeLineJoin ?? 'miter' : 'round'
		let limit = style?.strokeMiterLimit ?? 10
		let extent = cap === 'square' ? Math.SQRT2 : 1
		if (join === 'miter' && (this.curves.length > 1 || this.path.closed)) {
			extent = Math.max(extent, limit)
		}
		if (width <= 0 || !this.path.getBox()?.containsPointAfterExpanded(point, radius * extent)) {
			return false
		}

		let pattern = style?.strokeDashArray
		if (pattern?.length && pattern.some(value => value > 0)) {
			let runs = this.getRuns(pattern, style?.strokeDashOffset ?? 0)
			let solid = {strokeLineCap: cap, strokeLineJoin: join, strokeMiterLimit: limit}
			for (let run of runs) {
				if (run.isPointInStroke(point, width, solid)) {
					return true
				}
			}
			return false
		}

		return this.containsSolid(point, radius, cap, join, limit)
	}

	/** Include extensions outside the centerline bounds before testing segment bodies. */
	private containsSolid(
		point: Point,
		radius: number,
		cap: StrokeHitOptions['strokeLineCap'],
		join: StrokeHitOptions['strokeLineJoin'],
		limit: number
	): boolean {
		let curves = this.curves
		let closed = this.path.closed
		if (!curves.length) {
			let start = this.path.startPoint
			return cap === 'round' && distanceSquared(start, point) <= radius * radius
				|| cap === 'square' && Math.abs(point.x - start.x) <= radius && Math.abs(point.y - start.y) <= radius
		}

		if (!closed && cap === 'square'
			&& (squareCap(curves[0], 0, point, radius) || squareCap(curves[curves.length - 1], 1, point, radius))) {
			return true
		}

		// A short final segment can end inside the disk of its preceding join.
		// Only use whole disks when both endpoints are round or the path closes.
		let round = join === 'round' && (closed || cap === 'round')
		let joinRadius = join === 'miter' ? radius * Math.max(1, limit) : radius
		for (let i = 0; i < curves.length; i++) {
			let curve = curves[i]
			if (!round && (i > 0 || closed)
				&& distanceSquared(point, curve.startPoint) <= joinRadius * joinRadius
				&& inJoin(curves[i - 1] ?? curves[curves.length - 1], curve, point, radius, join, limit)) {
				return true
			}

			if (!curve.getBox().containsPointAfterExpanded(point, radius)) {
				continue
			}

			let closest = curve.closestPointTo(point)
			if (distanceSquared(closest, point) > radius * radius) {
				continue
			}

			// A nearest endpoint contributes a full disk only for a round cap or join.
			if (round) {
				return true
			}
			if (closest === curve.startPoint && (i > 0 || closed || cap !== 'round') && pastEnd(curve, 0, point)) {
				continue
			}
			if (closest === curve.endPoint && (i < curves.length - 1 || closed || cap !== 'round') && pastEnd(curve, 1, point)) {
				continue
			}
			return true
		}

		return false
	}

	/** Rebuild when a pattern or offset changes, including in-place array edits. */
	private getRuns(pattern: readonly number[], offset: number): CurvePath[] {
		let cache = this.dashes
		if (!cache || cache.offset !== offset || cache.pattern.length !== pattern.length
			|| pattern.some((value, i) => value !== cache!.pattern[i])) {
			if (pattern.some(value => !Number.isFinite(value) || value < 0) || !Number.isFinite(offset)) {
				throw new RangeError('Dash lengths must be finite and nonnegative and offset must be finite.')
			}

			let snapshot = [...pattern]
			let runs = splitDashes(this.path, snapshot, offset)
			this.dashes = cache = {pattern: snapshot, offset, runs}
		}
		return cache.runs
	}
}


/** Split at dash boundaries only. Internal vertices retain their joins. */
function splitDashes(path: CurvePath, pattern: number[], offset: number): CurvePath[] {
	let runs: CurvePath[] = []
	let length = path.getLength()
	let position = 0
	let startsSolid = false
	let generator = new DashArrayGenerator(pattern, offset)

	for (let {empty, solid} of generator.iterate()) {
		let start = position + empty
		if (start >= length) {
			break
		}

		position = Math.min(start + solid, length)
		if (solid > 0) {
			startsSolid ||= start === 0
			runs.push(path.partOf(path.tAtLength(start), path.tAtLength(position)))
		}

		if (position === length) {
			if (path.closed && startsSolid && runs.length > 1) {
				let first = runs.shift()!
				runs[runs.length - 1].addCurves(first.curves)
			}
			break
		}
	}

	return runs
}


/** A repeated Bezier control point can make the endpoint derivative vanish. */
function direction(curve: Curve, end: 0 | 1): Vector {
	let tangent = curve.tangentAt(end)
	if (!tangent.x && !tangent.y) {
		let start = curve.startPoint
		let finish = curve.endPoint
		if (curve instanceof CubicBezierCurve) {
			if (end && !curve.controlPoint1.equals(finish)) {
				start = curve.controlPoint1
			}
			else if (!end && !curve.controlPoint2.equals(start)) {
				finish = curve.controlPoint2
			}
		}
		tangent = Vector.fromDiff(finish, start)
	}
	return tangent.normalizeSelf()
}


/** Test the outward half-plane beyond the endpoint's normal. */
function pastEnd(curve: Curve, end: 0 | 1, point: Point): boolean {
	let vertex = end ? curve.endPoint : curve.startPoint
	let tangent = direction(curve, end)
	let projection = (point.x - vertex.x) * tangent.x + (point.y - vertex.y) * tangent.y
	return end ? projection > 0 : projection < 0
}


/** A square cap extends one radius past its endpoint along the tangent. */
function squareCap(curve: Curve, end: 0 | 1, point: Point, radius: number): boolean {
	let vertex = end ? curve.endPoint : curve.startPoint
	let x = point.x - vertex.x
	let y = point.y - vertex.y
	if (x * x + y * y > 2 * radius * radius) {
		return false
	}

	let tangent = direction(curve, end)
	let outward = (x * tangent.x + y * tangent.y) * (end ? 1 : -1)
	return outward >= 0 && outward <= radius && Math.abs(x * tangent.y - y * tangent.x) <= radius
}


/** Intersect the two outer offset lines, clipping to a bevel beyond the miter limit. */
function inJoin(
	before: Curve,
	after: Curve,
	point: Point,
	radius: number,
	join: StrokeHitOptions['strokeLineJoin'],
	limit: number
): boolean {
	let x = point.x - after.startPoint.x
	let y = point.y - after.startPoint.y
	let a = direction(before, 1)
	let b = direction(after, 0)
	let incoming = x * a.x + y * a.y
	let outgoing = x * b.x + y * b.y
	if (incoming < 0 || outgoing > 0) {
		return false
	}

	if (join === 'round') {
		return true
	}

	let cross = Math.abs(a.x * b.y - a.y * b.x)
	if (cross === 0) {
		return false
	}

	// The miter length in radii is 1 / cos(turn / 2).
	let cosine = a.x * b.x + a.y * b.y
	if (join === 'miter' && limit * limit * (1 + cosine) >= 2) {
		return Math.abs(a.x * y - a.y * x) <= radius && Math.abs(b.x * y - b.y * x) <= radius
	}

	return incoming - outgoing <= radius * cross
}
