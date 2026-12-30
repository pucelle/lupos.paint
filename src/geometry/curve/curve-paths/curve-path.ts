import {buildPath, CurvePathBuilder} from './curve-path-builder'
import {StrokeTester, type StrokeHitOptions} from './helpers/stroke-tester'
import {distanceSquared} from '../curves/helpers/closest-point'
import {Box, IntegralLookup, MathUtils, Matrix, Point, Vector} from 'ff-kit'
import {CurveData, CurveType} from '../types'
import {ArcCurve, Curve, CubicBezierCurve, LineCurve, QuadraticBezierCurve, EllipseCurve} from '../curves'
import {makeSVGPathD} from './helpers/svg-path-d'
import {pairCurves} from './helpers/path-mixer'


/** Represents a continuous path that caches its length, bounds, and stroke geometry. */
export class CurvePath extends CurvePathBuilder {

	/** Creates a path from serialized commands, or returns `null` for an empty list. */
	static fromCurveData(dataList: readonly CurveData[]): CurvePath | null {
		return buildPath(CurvePath, dataList)
	}

	/** Make a curve path from curve list. */
	static fromCurves(curveList: Curve[], closeIt: boolean = false): CurvePath | null {
		if (curveList.length === 0) {
			return null
		}

		let path = new CurvePath()
		path.addCurves(curveList)

		if (closeIt) {
			path.closePath()
		}

		return path
	}

	/** Connect the supplied points in order without modifying the input list. */
	static fromPoints(points: readonly Point[], closeIt: boolean = false): CurvePath | null {
		if (points.length < 2) {
			return null
		}

		let path = new CurvePath()

		for (let i = 1; i < points.length; i++) {
			path.addCurve(new LineCurve(points[i - 1], points[i]))
		}

		if (closeIt) {
			path.closePath()
		}

		return path
	}

	/** Curve list. */
	readonly curves: Curve[] = []

	/** Whether `closePath()` closes the path by returning to its starting point. */
	closed = false

	/** The starting position before the first segment is appended. */
	private moveToPoint: Point | null = null

	/** Cached accumulative length array. */
	private cachedLengths: number[] | null = null

	/** Cached bounding rect. */
	private cachedBox: Box | null = null

	/** Local stroke topology and painted dash intervals. */
	private strokeTester?: StrokeTester

	/** Serialized commands for the current path. */
	private cachedJson: Readonly<CurveData[]> | null = null

	/** Start point. */
	get startPoint(): Readonly<Point> {
		if (this.curves.length > 0) {
			return this.curves[0].startPoint
		}
		else {
			return this.moveToPoint!
		}
	}

	/** End point. */
	get endPoint(): Readonly<Point> {
		if (this.curves.length > 0) {
			return this.curves[this.curves.length - 1].endPoint
		}
		else {
			return this.startPoint
		}
	}

	/** Clears the cached results that depend on the previous segments. */
	private clearCache() {
		this.cachedLengths = null
		this.cachedBox = null
		this.cachedJson = null
		this.strokeTester = undefined
	}

	/** Add one curve to the end. */
	addCurve(curve: Curve) {
		this.curves.push(curve)
		this.clearCache()
	}

	/** Add a curve list to the end. */
	addCurves(curves: Curve[]) {

		// use `push(...list)` with list more than 6000 elements
		// will cause Maximum call stack exceed error.
		for (let curve of curves) {
			this.curves.push(curve)
		}

		this.clearCache()
	}

	/** Move to start point. */
	moveTo(x: number, y: number) {
		if (this.curves.length > 0) {
			throw new Error(`Doesn't support multiple "MoveTo" directive, you can only "MoveTo" at beginning!`)
		}

		this.addCurveData({
			type: CurveType.MoveTo,
			x,
			y,
		})
	}

	/** Close current path, add a line from end point to start point. */
	closePath() {
		let startPoint = this.startPoint
		let endPoint = this.endPoint

		if (!startPoint.equals(endPoint)) {
			this.curves.push(new LineCurve(endPoint, startPoint))
		}

		this.closed = true
		this.clearCache()
	}

	/** Add a curve data item.  */
	addCurveData(data: CurveData) {
		if (data.type === CurveType.MoveTo) {
			let {x, y} = data
			this.moveToPoint = new Point(x, y)
			this.clearCache()
		}

		else if (data.type === CurveType.LineTo) {
			let {x, y} = data

			this.addCurve(new LineCurve(
				this.endPoint,
				new Point(x, y)
			))
		}

		else if (data.type === CurveType.ArcTo) {
			let {x, y, r, largeArcFlag, clockwiseFlag} = data

			this.addCurve(new ArcCurve(
				this.endPoint,
				new Point(x, y),
				r,
				largeArcFlag,
				clockwiseFlag
			))
		}

		else if (data.type === CurveType.EllipseTo) {
			let {x, y, rx, ry, xAxisAngle, largeArcFlag, clockwiseFlag} = data

			this.addCurve(new EllipseCurve(
				this.endPoint,
				new Point(x, y),
				new Vector(rx, ry),
				xAxisAngle,
				largeArcFlag,
				clockwiseFlag
			))
		}

		else if (data.type === CurveType.QuadraticBezierTo) {
			let {cx, cy, x, y} = data

			this.addCurve(new QuadraticBezierCurve(
				this.endPoint,
				new Point(x, y),
				new Point(cx, cy),
			))
		}

		else if (data.type === CurveType.CubicBezierTo) {
			let {cx1, cy1, cx2, cy2, x, y} = data

			this.addCurve(new CubicBezierCurve(
				this.endPoint,
				new Point(x, y),
				new Point(cx1, cy1),
				new Point(cx2, cy2)
			))
		}

		else if (data.type === CurveType.Close) {
			this.closePath()
		}
	}

	/** Returns the cumulative arc length at the end of each segment. */
	getLengths(): number[] {
		if (this.cachedLengths) {
			return this.cachedLengths
		}

		let lengths: number[] = []
		let currentLength = 0

		for (let curve of this.curves) {
			currentLength += curve.getLength()
			lengths.push(currentLength)
		}

		return this.cachedLengths = lengths
	}

	/** Returns the approximate length of the entire path. */
	getLength(): number {
		let lengths = this.getLengths()
		return lengths.at(-1) ?? 0
	}

	/** Converts a fraction of the total arc length to a path parameter. */
	mapU2T(globalU: number): number {
		let {i, u} = this.mapGlobalU2Local(globalU)
		let curve = this.curves[i]
		let t = curve.mapU2T(u)

		return (i + t) / this.curves.length
	}

	/** Converts a path parameter to a fraction of the total arc length. */
	mapT2U(globalT: number): number {
		let {i, t} = this.mapGlobalT2Local(globalT)
		let curve = this.curves[i]
		let u = curve.mapT2U(t)
		let index = (i + u) / this.curves.length

		return IntegralLookup.lookupYRateByXRate(index, this.getLengths())
	}

	/**
	 * Returns the segment index and local parameter.
	 * Each segment spans an equal parameter interval.
	 */
	mapGlobalT2Local(globalT: number): {i: number, t: number} {
		let index = globalT * this.curves.length
		let i = Math.floor(index)

		if (i === this.curves.length) {
			i -= 1
		}

		let t = index - i

		return {i, t}
	}

	/** Converts a segment's local parameter to a parameter on the entire path. */
	mapLocalT2Global(curveIndex: number, curveT: number): number {
		return (curveIndex + curveT) / this.curves.length
	}

	/** Returns the segment index and local length fraction for a fraction of the total arc length. */
	mapGlobalU2Local(globalU: number): {i: number, u: number} {
		let il = IntegralLookup.lookupXRateByYRate(globalU, this.getLengths()) * this.curves.length
		let i = Math.min(Math.floor(il), this.curves.length - 1)
		let u = il - i

		return {i, u}
	}

	/** Converts a fraction of one segment's length to a fraction of the total arc length. */
	mapLocalU2Global(curveIndex: number, curveU: number): number {
		let lengths = this.getLengths()
		let startLength = curveIndex === 0 ? 0 : lengths[curveIndex - 1]
		let endLength = lengths[curveIndex]

		return MathUtils.mix(startLength, endLength, curveU) / this.getLength()
	}

	/** Returns the point at a path parameter between `0` and `1`. */
	pointAt(globalT: number): Point {
		let {i, t} = this.mapGlobalT2Local(globalT)
		return this.curves[i].pointAt(t)
	}

	/** Returns the point at the specified fraction of the total arc length. */
	spacedPointAt(globalU: number): Point {
		let {i, u} = this.mapGlobalU2Local(globalU)
		return this.curves[i].spacedPointAt(u)
	}

	/** Get generating parameter `t` at specified arc length. */
	tAtLength(length: number): number {
		let totalLength = this.getLength()
		let u = length / totalLength

		return this.mapU2T(u)
	}

	/** Get point at specified arc length. */
	pointAtLength(length: number): Point {
		let totalLength = this.getLength()
		let u = length / totalLength

		return this.spacedPointAt(u)
	}

	/** Returns points at equal parameter intervals, including both endpoints. */
	getPoints(divisions: number): Readonly<Point>[] {
		return this.samplePoints(divisions, false)
	}

	/** Returns points at equal distances along the path. */
	getSpacedPoints(divisions: number): Readonly<Point>[] {
		return this.samplePoints(divisions, true)
	}

	/**
	 * Samples the path while preserving the original endpoint objects,
	 * even for zero-length segments.
	 */
	private samplePoints(divisions: number, spaced: boolean): Point[] {
		let points: Point[] = [this.startPoint]
		for (let i = 1; i < divisions; i++) {
			let rate = i / divisions
			points.push(spaced ? this.spacedPointAt(rate) : this.pointAt(rate))
		}

		points.push(this.endPoint)
		return points
	}

	/** Returns the parameters of equally spaced points, including both endpoints. */
	getSpacedTs(divisions: number): number[] {
		let ts: number[] = [0]

		for (let d = 1; d < divisions; d++) {
			let u = d / divisions
			ts.push(this.mapU2T(u))
		}

		ts.push(1)

		return ts
	}

	/**
	 * Get a sequence of generating parameter t based on divisions of curvature adaptive.
	 * The bigger the curvature is, the more divisions to make.
	 */
	getCurvatureAdaptiveTs(maxPixelDiff: number = 0.25, scaling: number = 1): number[] {
		if (this.curves.length === 0) {
			return []
		}

		let ts: number[] = this.curves[0].getCurvatureAdaptiveTs(maxPixelDiff, scaling)

		for (let i = 1; i < this.curves.length; i++) {
			let curve = this.curves[i]
			let curveTs = curve.getCurvatureAdaptiveTs(maxPixelDiff, scaling)

			// Skip first
			for (let j = 1; j < curveTs.length; j++) {
				let t = curveTs[j]
				ts.push(this.mapLocalT2Global(i, t))
			}
		}

		return ts
	}

	/**
	 * Get a sequence of points based on adaptive divisions.
	 * The bigger the curvature is, the more divisions to make.
	 */
	getCurvatureAdaptivePoints(maxPixelDiff?: number, scaling?: number): Readonly<Point>[] {
		if (this.curves.length === 0) {
			return []
		}

		let points: Point[] = this.curves[0].getCurvatureAdaptivePoints(maxPixelDiff, scaling)

		for (let i = 1; i < this.curves.length; i++) {
			let curve = this.curves[i]
			let curvePoints = curve.getCurvatureAdaptivePoints(maxPixelDiff, scaling)

			// Skip first
			for (let j = 1; j < curvePoints.length; j++) {
				let p = curvePoints[j]
				points.push(p)
			}
		}

		return points
	}

	/**
	 * Get tangent vector by generating parameter `t`.
	 * The returned vector length also represent the changing speed of curve point based on t.
	 */
	tangentAt(globalT: number): Vector {
		let {i, t} = this.mapGlobalT2Local(globalT)
		return this.curves[i].tangentAt(t)
	}

	/**
	 * Get unit normal vector by generating parameter `t`.
	 * Normal vector direction is always equals tangent vector rotate 90° clockwise.
	 */
	normalAt(globalT: number, clockwiseFlag: 0 | 1): Vector {
		let {i, t} = this.mapGlobalT2Local(globalT)
		return this.curves[i].normalAt(t, clockwiseFlag)
	}

	/** Get curvature, which means `1 / Curvature Radius`. */
	curvatureAt(globalT: number): number {
		let {i, t} = this.mapGlobalT2Local(globalT)
		return this.curves[i].curvatureAt(t)
	}

	/**
	 * Get bounding rect of the curve - a rect box.
	 * Note its not affected by outer transform and stroking width.
	 */
	getBox(): Readonly<Box> | null {
		if (this.cachedBox) {
			return this.cachedBox
		}

		if (this.curves.length === 0) {
			return null
		}

		let box = Box.empty()

		for (let i = 0; i < this.curves.length; i++) {
			let curve = this.curves[i]
			box.unionSelf(curve.getBox())
		}

		return this.cachedBox = box!
	}

	/** Get partial curve by start and end generating parameters `t`. */
	partOf(startT: number, endT: number): CurvePath {
		let start = this.mapGlobalT2Local(startT)
		let end = this.mapGlobalT2Local(endT)
		let willClose = startT <= 0 && endT >= 1 && this.closed
		let path = new CurvePath()

		if (start.i === end.i) {
			path.addCurve(this.curves[start.i].partOf(start.t, end.t))
		}
		else {
			path.addCurve(this.curves[start.i].partOf(start.t, 1))
		}

		for (let i = start.i + 1; i < end.i; i++) {
			path.addCurve(this.curves[i])
		}

		if (start.i != end.i) {
			path.addCurve(this.curves[end.i].partOf(0, end.t))
		}

		if (willClose) {
			path.closePath()
		}

		return path
	}

	/** Execute a transform and get a new curve path. */
	transform(matrix: Matrix): CurvePath {
		let curves = this.curves.map(c => c.transform(matrix))
		let path = new CurvePath()
		path.addCurves(curves)
		path.closed = this.closed

		if (this.moveToPoint) {
			path.moveToPoint = matrix.transformPoint(this.moveToPoint)
		}

		return path
	}

	/** Convert all curves to cubic bezier curves. */
	toCubicBezierCurvePath(): CurvePath {
		let curves = this.curves.map(curve => curve.toCubicBezierCurves()).flat()
		return CurvePath.fromCurves(curves, this.closed)!
	}

	/** Whether equals another curve path. */
	equals(curvePath: CurvePath): boolean {
		if (this.closed !== curvePath.closed) {
			return false
		}

		if (this.curves.length !== curvePath.curves.length) {
			return false
		}

		for (let i = 0; i < this.curves.length; i++) {

			// Must be same type of curves.
			if (this.curves[i].constructor !== curvePath.curves[i].constructor) {
				return false
			}

			if (!this.curves[i].equals(curvePath.curves[i])) {
				return false
			}
		}

		return true
	}

	/** Make a mixer to mix from current curve to target. */
	makeMixer(to: CurvePath): (rate: number) => CurvePath {
		let {left, right} = pairCurves(this, to)
		let closed = this.closed

		return rate => {
			let curves = left.map((curve, i) => curve.mix(right[i], rate))
			return CurvePath.fromCurves(curves, closed)!
		}
	}

	/** Export as standardized JSON data. */
	toJSON(): Readonly<CurveData[]> {
		if (this.cachedJson) {
			return this.cachedJson
		}

		let pathData: CurveData[] = []
		let startPoint = this.startPoint

		if (!startPoint) {
			return pathData
		}

		pathData.push({
			type: CurveType.MoveTo,
			x: startPoint.x,
			y: startPoint.y,
		})

		for (let curve of this.curves) {
			pathData.push(curve.toJSON())
		}

		if (this.closed) {
			pathData.push({
				type: CurveType.Close,
			})
		}

		return this.cachedJson = pathData
	}

	/** Get the closest point in the curve path, to specified point. */
	closestPointTo(point: Point): Point {
		let distance = Infinity
		let closestPoint: Point

		for (let curve of this.curves) {
			let curveClosestPoint = curve.closestPointTo(point)
			let pointDistance = distanceSquared(curveClosestPoint, point)

			if (pointDistance < distance) {
				distance = pointDistance
				closestPoint = curveClosestPoint
			}
		}

		return closestPoint!
	}

	/** Knows X value, calc generating parameter `t`. */
	calcTsByX(x: number): number[] {
		let ts: number[] = []

		for (let i = 0; i < this.curves.length; i++) {
			let curve = this.curves[i]
			let curveTs = curve.calcTsByX(x)

			ts.push(...curveTs.map(t => this.mapLocalT2Global(i, t)))
		}

		return ts
	}

	/** Knows Y value, calc generating parameter `t`. */
	calcTsByY(y: number): number[] {
		let ts: number[] = []

		for (let i = 0; i < this.curves.length; i++) {
			let curve = this.curves[i]
			let curveTs = curve.calcTsByY(y)

			ts.push(...curveTs.map(t => this.mapLocalT2Global(i, t)))
		}

		return ts
	}

	/**
	 * Check whether a point inside the shape consist of points.
	 * Default value of `fillRule` is `nonzero`.
	 */
	isPointInside(point: Point, fillRule: 'nonzero' | 'evenodd' = 'nonzero'): boolean {
		return isFilled(this.getWindingNumber(point), fillRule)
	}

	/** Count signed crossings of a ray pointing right, ignoring tangential contacts. */
	getWindingNumber(point: Point): number {
		if (!this.closed || !this.getBox()?.containsPoint(point)) {
			return 0
		}

		let winding = 0

		for (let curve of this.curves) {
			let box = curve.getBox()
			if (box.y > point.y || box.bottom < point.y || box.right < point.x) {
				continue
			}

			// Compare heights between adjacent roots. At a shared vertex only the
			// segment on the positive Y side contributes, so a through-crossing counts once.
			let ts = curve.calcTsByY(point.y)
			for (let [i, t] of ts.entries()) {
				if (curve.pointAt(t).x < point.x) {
					continue
				}

				let before = t > 0 && curve.pointAt(((ts[i - 1] ?? 0) + t) / 2).y > point.y
				let after = t < 1 && curve.pointAt((t + (ts[i + 1] ?? 1)) / 2).y > point.y
				winding += Number(after) - Number(before)
			}
		}

		return winding
	}

	/** Whether the renderer can use local geometry for this stroke style. */
	$supportsStrokeHit(style: StrokeHitOptions): boolean {
		this.strokeTester ??= new StrokeTester(this)
		return this.strokeTester.supports(style)
	}

	/** Omit style for the original round-cap, round-join distance test. */
	isPointInStroke(point: Point, strokeWidth: number, style?: StrokeHitOptions): boolean {
		this.strokeTester ??= new StrokeTester(this)
		return this.strokeTester.contains(point, strokeWidth, style)
	}

	/**
	 * Get the distance from a point to curve path.
	 * Returns negative value if `considerFill=true` and point inside fill area of curve path.
	 */
	getDistance(point: Point, considerFill: boolean = true, fillRule: 'nonzero' | 'evenodd' = 'nonzero'): number {
		let inside = considerFill && this.isPointInside(point, fillRule)
		let distance = this.curves.length ? point.distanceTo(this.closestPointTo(point)) : Infinity
		return inside ? -distance : distance
	}

	/** Convert to svg path `d` property. */
	toSVGPathD(): string {
		return makeSVGPathD(this.toJSON())
	}

	/** Clone current curve path. */
	clone(): CurvePath {
		let path = new CurvePath()
		path.addCurves(this.curves)
		path.closed = this.closed
		path.moveToPoint = this.moveToPoint

		return path
	}
}


/** Apply the fill rule to the combined winding of all closed subpaths. */
export function isFilled(winding: number, fillRule: 'nonzero' | 'evenodd'): boolean {
	return fillRule === 'nonzero' ? winding !== 0 : winding % 2 !== 0
}
