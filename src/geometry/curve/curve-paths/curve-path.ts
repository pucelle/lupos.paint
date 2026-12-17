import {Box, IntegralLookup, MathUtils, Matrix, Point, Vector} from 'ff-kit'
import {CurveData, CurveType} from '../types'
import {ArcCurve, Curve, CubicBezierCurve, LineCurve, QuadraticBezierCurve, EllipseCurve} from '../curves'
import {makeSVGPathD} from './helpers/svg-path-d'
import {CurvePathMixer} from './helpers/path-mixer'


/** 
 * Contains a list of curves that connected in sequence,
 * and keep consistent APIs with Curve.
 * All curves inside must be continuous.
 */
export class CurvePath {

	/** Make a curve path from curve data list. */
	static fromCurveData(dataList: readonly CurveData[]): CurvePath | null {
		if (dataList.length === 0) {
			return null
		}

		if (dataList[0].type !== CurveType.MoveTo) {
			throw new Error(`Curve data must start with a "MoveTo"!`)
		}

		let path = new CurvePath()

		path.addCurveDataList(dataList)

		return path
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

	/** 
	 * Whether path closed.
	 * Readonly outside.
	 */
	closed: boolean = false
	
	/** Start point that move to. */
	private moveToPoint: Point = null as any

	/** Cached accumulative length array. */
	private cachedLengths: number[] | null = null

	/** Cached bounding rect. */
	private cachedBox: Box | null = null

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

	private clearCache() {
		this.cachedLengths = null
		this.cachedBox = null
		this.cachedJson = null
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

	/** Draw a line to target position. */
	lineTo(x: number, y: number) {
		this.addCurveData({
			type: CurveType.LineTo,
			x,
			y,
		})
	}

	/** Draw a line by a relative position, based on shifting current position. */
	lineBy(dx: number, dy: number) {
		let endPoint = this.endPoint

		this.addCurveData({
			type: CurveType.LineTo,
			x: endPoint.x + dx,
			y: endPoint.y + dy,
		})
	}

	/** Draw a horizontal line to target position. */
	hLineTo(x: number) {
		let endPoint = this.endPoint

		this.addCurveData({
			type: CurveType.LineTo,
			x,
			y: endPoint.y,
		})
	}

	/** Draw a horizontal line by a relative position, based on shifting current position. */
	hLineBy(dx: number) {
		let endPoint = this.endPoint

		this.addCurveData({
			type: CurveType.LineTo,
			x: endPoint.x + dx,
			y: endPoint.y,
		})
	}

	/** Draw a vertical line to target position. */
	vLineTo(y: number) {
		let endPoint = this.endPoint

		this.addCurveData({
			type: CurveType.LineTo,
			x: endPoint.x,
			y,
		})
	}

	/** Draw a vertical line by a relative position, based on shifting current position. */
	vLineBy(dy: number) {
		let endPoint = this.endPoint

		this.addCurveData({
			type: CurveType.LineTo,
			x: endPoint.x,
			y: endPoint.y + dy,
		})
	}

	/** Draw an arc to target position. */
	arcTo(
		x: number,
		y: number,
		r: number,
		largeArcFlag: 0 | 1 = 1,
		clockwiseFlag: 0 | 1 = 1
	) {
		this.addCurveData({
			type: CurveType.ArcTo,
			x,
			y,
			r,
			largeArcFlag,
			clockwiseFlag,
		})
	}

	/** Draw an arc by a relative position, based on shifting current position. */
	arcBy(
		dx: number,
		dy: number,
		r: number,
		largeArcFlag: 0 | 1 = 1,
		clockwiseFlag: 0 | 1 = 1
	) {
		let endPoint = this.endPoint

		this.addCurveData({
			type: CurveType.ArcTo,
			x: endPoint.x + dx,
			y: endPoint.y + dy,
			r,
			largeArcFlag,
			clockwiseFlag,
		})
	}

	/** Draw an ellipse to target position. */
	ellipseTo(
		x: number,
		y: number,
		rx: number,
		ry: number,
		xAxisAngle: number = 0,
		largeArcFlag: 0 | 1 = 1,
		clockwiseFlag: 0 | 1 = 1
	) {
		this.addCurveData({
			type: CurveType.EllipseTo,
			x,
			y,
			rx,
			ry,
			xAxisAngle,
			largeArcFlag,
			clockwiseFlag,
		})
	}

	/** Draw an ellipse by a relative position, based on shifting current position. */
	ellipseBy(
		dx: number,
		dy: number,
		rx: number,
		ry: number,
		xAxisAngle: number = 0,
		largeArcFlag: 0 | 1 = 1,
		clockwiseFlag: 0 | 1 = 1
	) {
		let endPoint = this.endPoint

		this.addCurveData({
			type: CurveType.EllipseTo,
			x: endPoint.x + dx,
			y: endPoint.y + dy,
			rx,
			ry,
			xAxisAngle,
			largeArcFlag,
			clockwiseFlag,
		})
	}

	/** Draw a quadratic bezier to target position. */
	quadraticBezierTo(
		x: number,
		y: number,
		cx: number,
		cy: number
	) {
		this.addCurveData({
			type: CurveType.QuadraticBezierTo,
			x,
			y,
			cx,
			cy,
		})
	}

	/** Draw a quadratic bezier by a relative position, based on shifting current position. */
	quadraticBezierBy(
		dx: number,
		dy: number,
		dcx: number,
		dcy: number
	) {
		let endPoint = this.endPoint
		
		this.addCurveData({
			type: CurveType.QuadraticBezierTo,
			x: dx + endPoint.x,
			y: dy + endPoint.y,
			cx: dcx + endPoint.x,
			cy: dcy + endPoint.y,
		})
	}

	/** Draw a cubic bezier to target position. */
	cubicBezierTo(
		x: number,
		y: number,
		cx1: number,
		cy1: number,
		cx2: number,
		cy2: number
	) {
		this.addCurveData({
			type: CurveType.CubicBezierTo,
			x,
			y,
			cx1,
			cy1,
			cx2,
			cy2,
		})
	}

	/** Draw a cubic bezier by a relative position, based on shifting current position. */
	cubicBezierBy(
		dx: number,
		dy: number,
		dcx1: number,
		dcy1: number,
		dcx2: number,
		dcy2: number
	) {
		let endPoint = this.endPoint

		this.addCurveData({
			type: CurveType.CubicBezierTo,
			x: dx + endPoint.x,
			y: dy + endPoint.y,
			cx1: dcx1 + endPoint.x,
			cy1: dcy1 + endPoint.y,
			cx2: dcx2 + endPoint.x,
			cy2: dcy2 + endPoint.y,
		})
	}

	/** Close current path, add a line from end point to start point. */
	closePath() {
		let startPoint = this.startPoint!
		let endPoint = this.endPoint!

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

	/** Append serialized commands in order, including the initial move and final close. */
	addCurveDataList(dataList: readonly CurveData[]) {
		for (let data of dataList) {
			this.addCurveData(data)
		}
	}

	/**
	 * Get an accumulated arc length list.
	 * It's list length is `curves.length` and is cacheable.
	 */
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

	/** 
	 * Get total curve arc length.
	 * This is not a accurate result, but normally no hurt. 
	 */
	getLength(): number {
		let lengths = this.getLengths()
		return lengths.at(-1) ?? 0
	}

	/** Map it's global arc length rate parameter `u` to global generating parameter `t`. */
	mapU2T(globalU: number): number {
		let {i, u} = this.mapGlobalU2Local(globalU)
		let curve = this.curves[i]
		let t = curve.mapU2T(u)

		return (i + t) / this.curves.length
	}

	/** Map it's generating parameter `t` to global arc length rate parameter `u`. */
	mapT2U(globalT: number): number {
		let {i, t} = this.mapGlobalT2Local(globalT)
		let curve = this.curves[i]
		let u = curve.mapT2U(t)
		let index = (i + u) / this.curves.length

		return IntegralLookup.lookupYRateByXRate(index, this.getLengths())
	}

	/** 
	 * Map a global generating parameter `t` to curve index and a local `u` parameter,
	 * according to comparing curve arc length.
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

	/** 
	 * Map curve index and associated local generating parameter `t`
	 * to global `t` parameter, according to comparing curve arc length.
	 */
	mapLocalT2Global(curveIndex: number, curveT: number): number {
		return (curveIndex + curveT) / this.curves.length
	}

	/** 
	 * Map a global arc length rate parameter `u` to curve index and a local `u` parameter,
	 * according to comparing curve arc length.
	 */
	mapGlobalU2Local(globalU: number): {i: number, u: number} {
		let il = IntegralLookup.lookupXRateByYRate(globalU, this.getLengths()) * this.curves.length
		let i = Math.min(Math.floor(il), this.curves.length - 1)
		let u = il - i

		return {i, u}
	}

	/** 
	 * Map curve index and associated local arc length rate parameter `u`
	 * to global `u` parameter, according to comparing curve arc length.
	 */
	mapLocalU2Global(curveIndex: number, curveU: number): number {
		let lengths = this.getLengths()
		let startLength = curveIndex === 0 ? 0 : lengths[curveIndex - 1]
		let endLength = lengths[curveIndex]

		return MathUtils.mix(startLength, endLength, curveU) / this.getLength()
	}
	
	/** Get point by global generating parameter `t` betweens 0~1. */
	pointAt(globalT: number): Point {
		let {i, t} = this.mapGlobalT2Local(globalT)
		return this.curves[i].pointAt(t)
	}

	/** Get point at arc length percentage, `u` betweens 0~1. */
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

	/** 
	 * Get a sequence of points based on divisions of equal-distanced `t`.
	 * Length of returned list is `divisions + 1`
	 * Not it normally doesn't include edge points.
	 */
	getPoints(divisions: number): Readonly<Point>[] {
		let points: Point[] = [this.startPoint]
		
		for (let d = 1; d < divisions; d++) {
			points.push(this.pointAt(d / divisions))
		}

		points.push(this.endPoint)

		return points
	}

	/** 
	 * Get a sequence of points based on divisions of equal-arc length `u`.
	 * Length of returned list is `divisions + 1`
	 * Not it normally doesn't include edge points.
	 */
	getSpacedPoints(divisions: number): Readonly<Point>[] {
		let points: Point[] = [this.startPoint]

		for (let d = 1; d < divisions; d++) {
			points.push(this.spacedPointAt(d / divisions))
		}

		points.push(this.endPoint)

		return points
	}

	/** 
	 * Get a sequence of generating parameter t based on divisions of equal-distanced arc length rate `u`.
	 * Length of returned list is `divisions + 1`.
	 */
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
	curvatureAt(globalT: number) {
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
		let mixer = new CurvePathMixer(this, to)

		return function(rate: number) {
			return mixer.mix(rate)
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
			let pointDistance = Vector.fromDiff(curveClosestPoint, point).getLength()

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

	/** 
	 * Check whether a point inside the stroke.
	 * Note it ignores stroke cap or stroke line join style,
	 * equals always choose rounded line cap/join style.
	 */
	isPointInStroke(point: Point, strokeWidth: number): boolean {
		let halfStrokeWidth = strokeWidth / 2

		if (!this.getBox()?.containsPointAfterExpanded(point, halfStrokeWidth)) {
			return false
		}

		for (let curve of this.curves) {
			if (!curve.getBox()?.containsPointAfterExpanded(point, halfStrokeWidth)) {
				continue
			}

			let closestPoint = curve.closestPointTo(point)
			if (Vector.fromDiff(closestPoint, point).getLength() <= halfStrokeWidth) {
				return true
			}
		}

		return false
	}

	/** 
	 * Get the distance from a point to curve path.
	 * Returns negative value if `considerFill=true` and point inside fill area of curve path.
	 */
	getDistance(point: Point, considerFill: boolean = true, fillRule: 'nonzero' | 'evenodd' = 'nonzero'): number {
		let distance = Infinity
		let inside = considerFill && this.isPointInside(point, fillRule)

		for (let curve of this.curves) {
			let closestPoint = curve.closestPointTo(point)
			let pointDistance = Vector.fromDiff(closestPoint, point).getLength()

			distance = Math.min(distance, Math.abs(pointDistance))
		}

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
