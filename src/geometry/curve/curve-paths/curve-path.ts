import {CurvePathBuilder} from './curve-path-builder'
import {StrokeTester, type StrokeHitOptions} from './helpers/stroke-tester'
import {lengthRatio} from '../length'
import {distanceSquared} from '../curves/helpers/closest-point'
import {Box, IntegralLookup, MathUtils, Matrix, Point, Vector} from 'ff-kit'
import {CurveData, CurveType} from '../types'
import {ArcCurve, Curve, CubicBezierCurve, LineCurve, QuadraticBezierCurve, EllipseCurve} from '../curves'
import {makeSVGPathD, parseSVGPathD} from './helpers/svg-path-d'
import {pairCurves} from './helpers/path-mixer'
import {CurvePathSmoother} from '../reshape/smoother'
import {GradientWidthStroker} from '../reshape/gradient-width-stroker'
import type {PathReshapeOptions, ReshapedPaths, ReshapeStrokeStyleData} from '../reshape/types'


/** Represents a continuous path that caches its length, bounds, and stroke geometry. */
export class CurvePath extends CurvePathBuilder {

	/** Creates a path from serialized commands, or returns `null` for an empty list. */
	static fromCurveData(dataList: readonly CurveData[]): CurvePath | null {
		return super.buildPath(CurvePath, dataList)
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

		else if (data.type === CurveType.ArcTo || data.type === CurveType.EllipseTo) {
			let {x, y, largeArcFlag, clockwiseFlag} = data
			let start = this.endPoint
			if (start.x === x && start.y === y) {
				return
			}

			let end = new Point(x, y)
			if (data.type === CurveType.ArcTo ? data.r <= 0 : data.rx <= 0 || data.ry <= 0) {
				this.addCurve(new LineCurve(start, end))
			}
			else if (data.type === CurveType.ArcTo) {
				this.addCurve(new ArcCurve(start, end, data.r, largeArcFlag, clockwiseFlag))
			}
			else {
				this.addCurve(new EllipseCurve(
					start, end, new Vector(data.rx, data.ry),
					data.xAxisAngle, largeArcFlag, clockwiseFlag
				))
			}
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
		return curve ? this.mapLocalT2Global(i, curve.mapU2T(u)) : 0
	}

	/** Converts a path parameter to a fraction of the total arc length. */
	mapT2U(globalT: number): number {
		let {i, t} = this.mapGlobalT2Local(globalT)
		let curve = this.curves[i]
		return curve ? this.mapLocalU2Global(i, curve.mapT2U(t)) : 0
	}

	/**
	 * Returns the segment index and local parameter.
	 * Each segment spans an equal parameter interval.
	 */
	mapGlobalT2Local(globalT: number): {i: number, t: number} {
		let index = globalT * this.curves.length

		// Multiplying an exact segment fraction can round to either side of its boundary.
		let boundary = Math.round(index)
		if (globalT === boundary / this.curves.length) {
			index = boundary
		}

		let i = Math.floor(index)

		if (i > 0 && i === this.curves.length) {
			i -= 1
		}

		let t = index - i

		return {i, t}
	}

	/** Converts a segment's local parameter to a parameter on the entire path. */
	mapLocalT2Global(curveIndex: number, curveT: number): number {
		return lengthRatio(curveIndex + curveT, this.curves.length)
	}

	/** Returns the segment index and local length fraction for a fraction of the total arc length. */
	mapGlobalU2Local(globalU: number): {i: number, u: number} {
		let il = IntegralLookup.lookupXRateByYRate(globalU, this.getLengths()) * this.curves.length
		let i = Math.min(Math.floor(il), Math.max(0, this.curves.length - 1))
		let u = il - i

		return {i, u}
	}

	/** Converts a fraction of one segment's length to a fraction of the total arc length. */
	mapLocalU2Global(curveIndex: number, curveU: number): number {
		let lengths = this.getLengths()
		let startLength = curveIndex === 0 ? 0 : lengths[curveIndex - 1]
		let endLength = lengths[curveIndex]

		return lengthRatio(MathUtils.mix(startLength, endLength, curveU), this.getLength())
	}

	/** Returns the point at a path parameter between `0` and `1`. */
	pointAt(globalT: number): Point {
		let {i, t} = this.mapGlobalT2Local(globalT)
		return this.curves[i]?.pointAt(t) ?? this.moveToPoint?.clone() ?? new Point()
	}

	/** Returns the point at the specified fraction of the total arc length. */
	spacedPointAt(globalU: number): Point {
		let {i, u} = this.mapGlobalU2Local(globalU)
		return this.curves[i]?.spacedPointAt(u) ?? this.pointAt(0)
	}

	/** Get generating parameter `t` at specified arc length. */
	tAtLength(length: number): number {
		return this.mapU2T(lengthRatio(length, this.getLength()))
	}

	/** Returns the point at the given length, or the origin for an empty path. */
	pointAtLength(length: number): Point {
		return this.spacedPointAt(lengthRatio(length, this.getLength()))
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
		if (!this.startPoint) {
			return []
		}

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

		let ts = [0]
		for (let i = 0; i < this.curves.length; i++) {
			let local = this.curves[i].getCurvatureAdaptiveTs(maxPixelDiff, scaling)

			// Each segment starts at the previous segment's endpoint.
			for (let j = 1; j < local.length; j++) {
				ts.push(this.mapLocalT2Global(i, local[j]))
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

		let points = [this.startPoint]
		for (let curve of this.curves) {
			let local = curve.getCurvatureAdaptivePoints(maxPixelDiff, scaling)
			for (let j = 1; j < local.length; j++) {
				points.push(local[j])
			}
		}

		return points
	}

	/** Returns the tangent, or a zero vector when the path has no segments. */
	tangentAt(globalT: number): Vector {
		let {i, t} = this.mapGlobalT2Local(globalT)
		return this.curves[i]?.tangentAt(t) ?? new Vector()
	}

	/** Returns the unit normal, or a zero vector when the path has no segments. */
	normalAt(globalT: number, clockwiseFlag: 0 | 1): Vector {
		let {i, t} = this.mapGlobalT2Local(globalT)
		return this.curves[i]?.normalAt(t, clockwiseFlag) ?? new Vector()
	}

	/** Returns the curvature, or zero when the path has no segments. */
	curvatureAt(globalT: number): number {
		let {i, t} = this.mapGlobalT2Local(globalT)
		return this.curves[i]?.curvatureAt(t) ?? 0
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

	/** Returns the requested interval without adding a segment at an exact end boundary. */
	partOf(startT: number, endT: number): CurvePath {
		if (!this.curves.length || startT === 0 && endT === 1) {
			return this.clone()
		}

		let path = new CurvePath()
		if (startT === endT) {
			path.moveToPoint = this.pointAt(startT)
			return path
		}

		let start = this.mapGlobalT2Local(startT)
		let end = this.mapGlobalT2Local(endT)

		// A new path has no cached geometry to invalidate between segments.
		path.curves.push(this.curves[start.i].partOf(start.t, start.i === end.i ? end.t : 1))

		for (let i = start.i + 1; i < end.i; i++) {
			path.curves.push(this.curves[i])
		}

		if (start.i !== end.i && end.t > 0) {
			path.curves.push(this.curves[end.i].partOf(0, end.t))
		}

		return path
	}

	/**
	 * Returns the centerline after trimming and smoothing, together with its optional outline.
	 * Empty and zero-length centerlines skip stroking. Other closed centerlines reject it.
	 */
	reshape(
		options: PathReshapeOptions,
		viewScaling = 1,
		style?: ReshapeStrokeStyleData
	): ReshapedPaths {
		let {partial, smooth, gradientStroking} = options
		let continuous: CurvePath = this

		if (partial && this.curves.length) {
			continuous = this.partOf(partial[0], partial[1])
		}

		if (smooth && continuous.curves.length) {
			let {radius, cornerIndices} = smooth
			let smoother = new CurvePathSmoother(continuous, radius, cornerIndices)
			continuous = CurvePath.fromCurves(smoother.generate(), continuous.closed)!
		}

		let result = gradientStroking
			? continuous.$createOutline(gradientStroking, viewScaling, style)
			: continuous

		return {continuous, result}
	}

	/** @internal Creates the stroke outline, preserving every dash unless rendering a tapered tip. */
	$createOutline(
		gradientStroking: NonNullable<PathReshapeOptions['gradientStroking']>,
		viewScaling: number,
		style: ReshapeStrokeStyleData = {},
		tipTolerance = 0
	): CurvePath | CurvePathGroup {
		if (!this.curves.length || !(this.getLength() > 0)) {
			return this
		}

		if (this.closed) {
			throw new Error(`Can't apply gradient stroking to closed path!`)
		}

		let stroker = new GradientWidthStroker(
			this,
			viewScaling,
			gradientStroking.indexRange,
			gradientStroking.startWidth,
			gradientStroking.endWidth,
			gradientStroking.power,
			style.strokeLineCap,
			style.strokeLineJoin,
			style.strokeMiterLimit,
			style.dashArray,
			style.dashOffset
		)

		let parts = stroker.getDashParts(tipTolerance)
		if (parts) {
			let group = new CurvePathGroup()
			for (let part of parts) {
				let curves = stroker.generate(part.path, part.startLength)
				let outline = CurvePath.fromCurves(curves, true)
				if (outline) {
					group.addCurvePath(outline)
				}
			}

			return group
		}
		else {
			return CurvePath.fromCurves(stroker.generate(this, 0), true) ?? this
		}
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
		return CurvePath.fromCurves(curves, this.closed) ?? this.clone()
	}

	/** Whether equals another curve path. */
	equals(curvePath: CurvePath): boolean {
		if (this.closed !== curvePath.closed) {
			return false
		}

		if (this.curves.length !== curvePath.curves.length) {
			return false
		}

		if (!this.curves.length) {
			let other = curvePath.moveToPoint
			return this.moveToPoint === other || !!(other && this.moveToPoint?.equals(other))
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

	/** Returns the nearest point, using the move point or origin for an empty path. */
	closestPointTo(point: Point): Point {
		let distance = Infinity
		let closestPoint: Point | undefined

		for (let curve of this.curves) {
			let curveClosestPoint = curve.closestPointTo(point)
			let pointDistance = distanceSquared(curveClosestPoint, point)

			if (pointDistance < distance) {
				distance = pointDistance
				closestPoint = curveClosestPoint
			}
		}

		return closestPoint ?? this.pointAt(0)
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
		return CurvePath.isFilled(this.getWindingNumber(point), fillRule)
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


/** Represents a compound path made up of independent subpaths. */
export class CurvePathGroup extends CurvePathBuilder {

	/** Creates a compound path from serialized commands, or returns `null` for an empty list. */
	static fromCurveData(dataList: readonly CurveData[]): CurvePathGroup | null {
		return super.buildPath(CurvePathGroup, dataList)
	}

	/** Make a path from a curve path list. */
	static fromCurvePaths(curvePathList: CurvePath[], closeIt: boolean = false): CurvePathGroup | null {
		if (curvePathList.length === 0) {
			return null
		}

		let path = new CurvePathGroup()
		path.addCurvePaths(curvePathList)

		if (closeIt) {
			path.closePath()
		}

		return path
	}

	/** Parse SVG path data, keeping each absolute move as a separate subpath. */
	static fromSVGPathD(d: string): CurvePathGroup | null {
		let group = new CurvePathGroup()
		parseSVGPathD(d, group)
		return group
	}


	/** Curve path list. */
	readonly curvePaths: CurvePath[] = []

	/** Start point. */
	get startPoint(): Readonly<Point> {
		if (this.curvePaths.length > 0) {
			return this.curvePaths[0].startPoint
		}
		else {
			throw new Error(`Expected an initial move.`)
		}
	}

	/** The current endpoint of the last subpath. */
	get endPoint(): Readonly<Point> {
		return this.getEndCurvePath().endPoint
	}

	/** Add one curve path to the end. */
	addCurvePath(path: CurvePath) {
		this.curvePaths.push(path)
	}

	/** Add a curve path list to the end. */
	addCurvePaths(paths: CurvePath[]) {

		// Note using `push(...list)` with list having more than 6000 elements
		// will cause Maximum call stack exceed error.
		for (let path of paths) {
			this.curvePaths.push(path)
		}
	}

	/** Returns the active subpath. Throws if no subpath has started. */
	private getEndCurvePath(): CurvePath {
		if (this.curvePaths.length === 0) {
			throw new Error(`Expected an active subpath.`)
		}

		return this.curvePaths[this.curvePaths.length - 1]
	}

	/** Begin a new subpath at the specified point. */
	moveTo(x: number, y: number) {
		let path = new CurvePath()
		path.moveTo(x, y)
		this.addCurvePath(path)
	}

	/** Close current path, add a line from end point to start point. */
	closePath() {
		let path = this.getEndCurvePath()
		path.closePath()
	}

	/** Add a curve data item.  */
	addCurveData(data: CurveData) {
		if (data.type === CurveType.MoveTo) {
			this.moveTo(data.x, data.y)
		}
		else {
			this.getEndCurvePath().addCurveData(data)
		}
	}

	/** Combine the cached bounds of all subpaths that have drawable segments. */
	getBoundingBox(): Box | null {
		let box: Box | null = null

		for (let path of this.curvePaths) {
			let bounds = path.getBox()
			if (bounds) {
				if (box) {
					box.unionSelf(bounds)
				}
				else {
					box = bounds.clone()
				}
			}
		}

		return box
	}

	/** Execute a transform and get a new path. */
	transform(matrix: Matrix): CurvePathGroup | null {
		let paths = this.curvePaths.map(c => c.transform(matrix))
		let path = new CurvePathGroup()
		path.addCurvePaths(paths)

		return path
	}

	/** Export as standardized JSON data. */
	toJSON(): CurveData[] {
		let pathData: CurveData[] = []

		for (let path of this.curvePaths) {
			for (let command of path.toJSON()) {
				pathData.push(command)
			}
		}

		return pathData
	}

	/**
	 * Check whether a point inside current path group.
	 * Default value of `fillRule` is `nonzero`.
	 */
	isPointInside(point: Point, fillRule: 'nonzero' | 'evenodd' = 'nonzero'): boolean {
		let winding = 0
		for (let path of this.curvePaths) {
			winding += path.getWindingNumber(point)
		}

		return CurvePathGroup.isFilled(winding, fillRule)
	}

	/** A native fallback must test the complete compound path. */
	$supportsStrokeHit(style: StrokeHitOptions): boolean {
		return this.curvePaths.every(path => path.$supportsStrokeHit(style))
	}

	/** Each subpath restarts the dash pattern and has its own caps. */
	isPointInStroke(point: Point, strokeWidth: number, style?: StrokeHitOptions): boolean {
		for (let path of this.curvePaths) {
			if (path.isPointInStroke(point, strokeWidth, style)) {
				return true
			}
		}

		return false
	}

	/** Convert to svg path `d` property. */
	toSVGPathD(): string {
		let d = ''

		for (let path of this.curvePaths) {
			d += path.toSVGPathD()
		}

		return d
	}

	/** Clone current curve path. */
	clone(): CurvePathGroup {
		let group = new CurvePathGroup()
		group.addCurvePaths(this.curvePaths.map(path => path.clone()))

		return group
	}
}
