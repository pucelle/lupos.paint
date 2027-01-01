import {Box, Matrix, Point, Vector, IntegralLookup} from 'ff-kit'
import {lengthRatio} from '../length'
import {distanceSquared} from './helpers/closest-point'
import {CurveData} from '../types'
import {CubicBezierCurve} from './cubic-bezier'
import {getCurvatureAdaptiveDivisions} from './helpers/curvature-adaptive'


// Reference to:
// https://github.com/mrdoob/three.js/blob/dev/src/extras/core/Curve.js


/** Abstract class of all the curves, even line. */
export abstract class Curve {

	/** 
	 * Default division count, must larger than 1.
	 * This value is used to make an equivalent-t sampling,
	 * It affects the precision of equal-length or equal-curvature division.
	 * 
	 * The default value `12` come from source codes of three.js,
	 * It causes about 0.8% error for circle, and about 0.25px error for 30px circle.
	 * Normally no need to increase it because default division normally provides only for testing.
	 */
	lengthDivisions: number = 12

	/** Curve start point. */
	readonly startPoint: Readonly<Point>

	/** Curve end point. */
	readonly endPoint: Readonly<Point>

	/** 
	 * Cached accumulate curve lengths.
	 * List length is `lengthDivisions`, start value is not 0.
	 */
	protected cachedLengths: number[] | null = null

	/** Cached points got from `getPoints`. */
	protected cachedPoints: Readonly<Point>[] | null = null

	/** Cached bounding box. */
	protected cachedBox: Readonly<Box> | null = null

	constructor(startPoint: Point, endPoint: Point) {
		this.startPoint = startPoint
		this.endPoint = endPoint
	}

	/**
	 * Get an accumulated arc length list.
	 * The got length of list is `lengthDivisions`, end value is total length.
	 */
	getLengths(divisions: number = this.lengthDivisions): number[] {
		if (this.cachedLengths?.length === divisions) {
			return this.cachedLengths
		}

		let lengths: number[] = []
		let points = this.getPoints(divisions)
		let currentLength = 0
		let lastPoint = this.startPoint

		for (let d = 1; d <= divisions; d++) {
			let point = points[d]

			// For a low count of division, sampling `ds/dt` can gain better result.
			currentLength += point.distanceTo(lastPoint)

			lengths.push(currentLength)
			lastPoint = point
		}

		if (divisions === this.lengthDivisions) {
			this.cachedLengths = lengths
		}

		return lengths
	}

	/** 
	 * Get total curve arc length.
	 * This is not a accurate result, but normally no hurt,
	 * normally at most (π - sin(π / 12) * 12) / π = 1.1% difference.
	 */
	getLength(): number {
		let lengths = this.getLengths()
		return lengths[lengths.length - 1]
	}

	/** Map arc length rate parameter `u` to generating parameter `t`. */
	mapU2T(u: number): number {
		return IntegralLookup.lookupXRateByYRate(u, this.getLengths())
	}

	/** Map generating parameter `t` to arc length rate parameter `u`. */
	mapT2U(t: number): number {
		return IntegralLookup.lookupYRateByXRate(t, this.getLengths())
	}

	/** Get generating parameter `t` at specified arc length. */
	tAtLength(length: number): number {
		return this.mapU2T(lengthRatio(length, this.getLength()))
	}

	/** 
	 * Get tangent vector by generating parameter `t`.
	 * The returned vector length also represent the changing speed of arc length by t - `dL/dt`.
	 * This is a approximate method, better ways need solving `dL/dt`. 
	 */
	tangentAt(t: number): Vector {
		let point1 = this.pointAt(t)
		let point2 = this.pointAt(t + 0.001)

		return Vector.fromDiff(point2, point1).multiplyScalarSelf(1000)
	}

	/** 
	 * Get unit normal vector by generating parameter `t`.
	 * Normal vector direction is always equals tangent vector rotate +-90° clockwise.
	 */
	normalAt(t: number, clockwiseFlag: 0 | 1): Vector {
		let tangent = this.tangentAt(t)
		return tangent.rotateSelf(clockwiseFlag ? Math.PI / 2 : -Math.PI / 2).normalizeSelf()
	}

	/** Get curvature, which means `1 / Curvature Radius`. */
	curvatureAt(t: number): number {
		let point1 = this.pointAt(t - 0.001)
		let point2 = this.pointAt(t)
		let point3 = this.pointAt(t + 0.001)

		// Solution 1:
		// Curvature C = 1 / R
		// Curvature Radius R = ds / dθ
		// C = dθ / ds

		// Solution 2:
		// C = |x'y'' - x''y'| / (x'^2 + y'^2)^1.5
		// x' = (x(t+Δt) - x(t)) / Δt
		// x'' = (x(t+2Δt) + x(t) - 2*x(t+Δt)) / Δt^2
		// ...

		// Solution 3:
		// C = 4S/abc
		// S = ∑(i=1~n) 0.5 * (xi * yi⊕1 - xi⊕1 * yi)

		let x1 = point1.x
		let y1 = point1.y
		let x2 = point2.x
		let y2 = point2.y
		let x3 = point3.x
		let y3 = point3.y
		let c = Math.sqrt((x3 - x1) ** 2 + (y3 - y1) ** 2)
		
		return 8 * Math.abs(x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2))
			/ (c ** 3)
	}
			
	/** Get point at arc length percentage, `u` betweens 0~1. */
	spacedPointAt(u: number): Point {
		return this.pointAt(this.mapU2T(u))
	}

	/** Get point at specified arc length. */
	pointAtLength(length: number): Point {
		return this.spacedPointAt(lengthRatio(length, this.getLength()))
	}

	/** 
	 * Get a sequence of points based on divisions of equal-distanced `t`.
	 * Length of returned list is `divisions + 1`, and is cacheable.
	 * For cubic bezier, the equal-t division has a little like equal-curvature division,
	 * The more curvature, the shorter of the segment.
	 */
	getPoints(divisions: number = this.lengthDivisions): Readonly<Point>[] {
		if (this.cachedPoints && this.cachedPoints.length === divisions + 1) {
			return this.cachedPoints
		}

		let points: Point[] = [this.startPoint]
		
		for (let d = 1; d < divisions; d++) {
			let t = d / divisions
			points.push(this.pointAt(t))
		}

		points.push(this.endPoint)

		if (divisions === this.lengthDivisions) {
			this.cachedPoints = points
		}

		return points
	}

	/** 
	 * Get a sequence of points based on divisions of equal-distanced arc length rate `u`.
	 * Length of returned list is `divisions + 1`.
	 */
	getSpacedPoints(divisions: number = this.lengthDivisions): Readonly<Point>[] {
		let points: Point[] = [this.startPoint]

		for (let d = 1; d < divisions; d++) {
			let u = d / divisions
			points.push(this.spacedPointAt(u))
		}

		points.push(this.endPoint)

		return points
	}

	/** 
	 * Get a sequence of generating parameter t based on divisions of equal-distanced arc length rate `u`.
	 * Length of returned list is `divisions + 1`.
	 */
	getSpacedTs(divisions: number = this.lengthDivisions): number[] {
		let ts: number[] = [0]
		
		for (let d = 1; d <= divisions; d++) {
			let u = d / divisions
			ts.push(this.mapU2T(u))
		}

		return ts
	}

	/** 
	 * Get a sequence of points based on adaptive divisions.
	 * The bigger the curvature is, the more divisions to make.
	 * About `segmentCurvature`, reference to `getEqualCurvaturePoints`,
	 */
	getCurvatureAdaptivePoints(segmentCurvature?: number, scaling?: number): Readonly<Point>[] {
		let points: Point[] = [this.startPoint]
		let ts = this.getCurvatureAdaptiveTs(segmentCurvature, scaling)
		
		for (let i = 1; i < ts.length; i++) {
			let t = ts[i]
			points.push(this.pointAt(t))
		}

		return points
	}

	/** 
	 * Get a sequence of generating parameter t based on divisions of curvature adaptive.
	 * The bigger the curvature is, the more divisions to make.
	 */
	getCurvatureAdaptiveTs(maxPixelDiff: number = 0.25, scaling: number = 1): number[] {
		let curvatureSqrtIntegral = this.generateCurvatureSqrtIntegral(this.lengthDivisions, scaling)
		let totalCurvatureSqrt = curvatureSqrtIntegral[curvatureSqrtIntegral.length - 1]
		let averageCurvatureSqrt = totalCurvatureSqrt / curvatureSqrtIntegral.length
		let length = this.getLength()
		let newDivisions = getCurvatureAdaptiveDivisions(averageCurvatureSqrt, length, maxPixelDiff, scaling)

		if (newDivisions < 1 || !Number.isFinite(newDivisions)) {

			// A straight Bézier can double back with zero curvature.
			// Keep its turns when the chord would omit visible travel.
			if (length > this.startPoint.distanceTo(this.endPoint) + maxPixelDiff / scaling) {

				// The two axes can locate the same turn at slightly different parameters.
				let turns = this.calcExtremeTs().filter((t, i, ts) => {
					return i === 0 || t - ts[i - 1] > Math.sqrt(Number.EPSILON)
				})

				return [0, ...turns, 1]
			}

			return [0, 1]
		}

		newDivisions = Math.floor(newDivisions)
		
		let ts: number[] = [0]

		for (let d = 1; d < newDivisions; d++) {
			let c = d / newDivisions
			let t = IntegralLookup.lookupXRateByYRate(c, curvatureSqrtIntegral)

			ts.push(t)
		}

		ts.push(1)

		return ts
	}

	/** 
	 * Sampling curvature as `C`,
	 * do `∫C^0.5dt` and make a integral graph.
	 * Resulted list length is `divisions`.
	 */
	private generateCurvatureSqrtIntegral(divisions: number, scaling: number): number[] {
		let accumulated: number[] = []
		let total = 0

		for (let d = 1; d <= divisions; d++) {

			// Must minus 0.5 here to balance.
			let t = (d - 0.5) / divisions
			
			let curvature = this.curvatureAt(t)

			// A infinite curvature is meaningless and will make the whole calculation wrong.
			// Normally if assume drawing curve as pixels 1:1, the most curvature that can be recognized is 1.
			curvature = Math.min(curvature, scaling)

			total += Math.sqrt(curvature)
			accumulated.push(total)
		}

		return accumulated
	}

	/** Get partial curve by start and end generating parameters `t`. */
	partOf(startT: number, endT: number): this {
		if (startT <= 0 && endT >= 1) {
			return this
		}

		return this.getUnFulfilledPartOf(startT, endT)
	}

	/** 
	 * Get box of current curve.
	 * Note it's not affected by outer transform and stroking width.
	 */
	getBox(): Readonly<Box> {
		if (this.cachedBox) {
			return this.cachedBox
		}

		let box = Box.fromCoords(this.startPoint, this.endPoint)!

		for (let t of this.calcExtremeTs()) {
			box.expandToContainSelf(this.pointAt(t))
		}

		return this.cachedBox = box
	}

	/** Refine each sampled local minimum, including both endpoint neighborhoods. */
	closestPointTo(point: Point): Readonly<Point> {
		let samples = this.getPoints()
		let divisions = samples.length - 1
		let closest = samples[0]
		let before = Infinity
		let current = distanceSquared(closest, point)
		let best = current

		for (let i = 0; i <= divisions; i++) {
			if (current === 0) {
				return samples[i]
			}

			let after = i < divisions ? distanceSquared(samples[i + 1], point) : Infinity
			if (current <= before && current <= after) {
				if (current < best) {
					best = current
					closest = samples[i]
				}

				let low = Math.max(0, i - 1) / divisions
				let high = Math.min(divisions, i + 1) / divisions
				let candidate = this.refineClosest(point, low, high)
				let distance = distanceSquared(candidate, point)

				if (distance < best) {
					best = distance
					closest = candidate
				}
			}

			before = current
			current = after
		}

		return closest
	}

	/** Golden-section search retains one interior sample when narrowing the interval. */
	private refineClosest(point: Point, low: number, high: number): Point {
		let ratio = (Math.sqrt(5) - 1) / 2
		let left = this.pointAt(high - ratio * (high - low))
		let right = this.pointAt(low + ratio * (high - low))
		let a = distanceSquared(left, point)
		let b = distanceSquared(right, point)

		while (high - low > 1e-12) {
			if (a <= b) {
				high = low + ratio * (high - low)
				right = left
				b = a
				left = this.pointAt(high - ratio * (high - low))
				a = distanceSquared(left, point)
			}
			else {
				low = high - ratio * (high - low)
				left = right
				a = b
				right = this.pointAt(low + ratio * (high - low))
				b = distanceSquared(right, point)
			}
		}

		return a <= b ? left : right
	}

	/** Find parameters where the curve crosses the given X coordinate. */
	calcTsByX(x: number): number[] {
		return this.calcTsByCoordinate('x', x, this.calcXExtremeTs())
	}

	/** Find parameters where the curve crosses the given Y coordinate. */
	calcTsByY(y: number): number[] {
		return this.calcTsByCoordinate('y', y, this.calcYExtremeTs())
	}

	/** Split at extrema so each interval has at most one distinct crossing. */
	private calcTsByCoordinate(axis: 'x' | 'y', value: number, extrema: number[]): number[] {
		let ts: number[] = []
		let start = 0

		for (let end of [...extrema, 1]) {
			let low = start
			let high = end
			let from = this.pointAt(low)[axis]
			let to = this.pointAt(high)[axis]
			start = end

			if (from === to || value < Math.min(from, to) || value > Math.max(from, to)) {
				continue
			}

			if (value === from || value === to) {
				let t = value === from ? low : high
				if (ts.at(-1) !== t) {
					ts.push(t)
				}
				continue
			}

			for (let i = 0; i < 24; i++) {
				let mid = (low + high) / 2
				if ((this.pointAt(mid)[axis] < value) === (from < to)) {
					low = mid
				}
				else {
					high = mid
				}
			}

			ts.push((low + high) / 2)
		}

		return ts
	}

	/** Get partial curve by start and end generating parameter `t`. */
	protected abstract getUnFulfilledPartOf(startT: number, endT: number): this

	/** 
	 * Get extreme generating parameters `t`, where `dx / dt = 0` or `dy / dt = 0`.
	 * Exclude start and end point, always sort from lower to upper.
	 * Note this doesn't be affected by outer transform.
	 */
	protected abstract calcExtremeTs(): number[]

	/** 
	 * Get extreme generating parameters `t`, where `dx / dt = 0`.
	 * Exclude start and end point, always sort from lower to upper.
	 */
	protected abstract calcXExtremeTs(): number[]

	/** 
	 * Get extreme generating parameters `t`, where `dy / dt = 0`.
	 * Exclude start and end point, always sort from lower to upper.
	*/
	protected abstract calcYExtremeTs(): number[]

	/** Get point by generating parameter `t` betweens 0~1. */
	abstract pointAt(t: number): Point

	/** Do transform, returns a new curve. */
	abstract transform(matrix: Matrix): Curve

	/** Convert current curve to cubic bezier curves, then can mix it easier with another. */
	abstract toCubicBezierCurves(): CubicBezierCurve[]

	/** Whether equals another same type curve. */
	abstract equals(curve: this): boolean

	/** Export as standardized JSON data. */
	abstract toJSON(): CurveData
}
