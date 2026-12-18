import type {StrokeHitOptions} from './helpers/stroke-tester'
import {Box, MathUtils, Matrix, Point, Vector} from 'ff-kit'
import {CurveData, CurveType} from '../types'
import {CurvePath, isFilled} from './curve-path'
import {parseSVGPathD} from './helpers/svg-path-d'
import {CubicBezierCurve, QuadraticBezierCurve} from '../curves'


/** 
 * Represent a group of curve paths, which may not connect from head to tail.
 * This is just a convenient API for containing several not continuous curves inside one object,
 * e.g., can output them into a single svg <path>.
 */
export class CurvePathGroup {
	
	/** Make a path from curve data list. */
	static fromCurveData(dataList: readonly CurveData[]): CurvePathGroup | null {
		if (dataList.length === 0) {
			return null
		}

		if (dataList[0].type !== CurveType.MoveTo) {
			throw new Error(`Curve data must start with a "MoveTo"!`)
		}

		let path = new CurvePathGroup()

		path.addCurveDataList(dataList)

		return path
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
		let path = new CurvePath()
		let closed = false

		group.addCurvePath(path)

		for (let {command, values} of parseSVGPathD(d)) {
			if (closed || (command === 'M' && path.startPoint)) {
				path = new CurvePath()
				group.addCurvePath(path)
				closed = false
			}

			if (command === 'M') {
				if (values.length !== 2) {
					throw new Error(`"M" command must have two values followed!`)
				}
				path.moveTo(values[0], values[1])
			}
			
			else if (command === 'm') {
				throw new Error(`Not support "m" command!`)
			}

			else if (command === 'Z' || command === 'z') {
				path.closePath()
				closed = true
			}

			else if (command === 'L') {
				if (values.length !== 2) {
					throw new Error(`"L" command must have two values followed!`)
				}
				path.lineTo(values[0], values[1])
			}

			else if (command === 'l') {
				if (values.length !== 2) {
					throw new Error(`"l" command must have two values followed!`)
				}
				path.lineBy(values[0], values[1])
			}

			else if (command === 'H') {
				if (values.length !== 1) {
					throw new Error(`"H" command must have 1 value followed!`)
				}
				path.hLineTo(values[0])
			}

			else if (command === 'h') {
				if (values.length !== 1) {
					throw new Error(`"h" command must have 1 value followed!`)
				}
				path.hLineBy(values[0])
			}

			else if (command === 'V') {
				if (values.length !== 1) {
					throw new Error(`"V" command must have 1 value followed!`)
				}
				path.vLineTo(values[0])
			}

			else if (command === 'v') {
				if (values.length !== 1) {
					throw new Error(`"v" command must have 1 value followed!`)
				}
				path.vLineBy(values[0])
			}

			else if (command === 'C') {
				if (values.length !== 6) {
					throw new Error(`"C" command must have 6 values followed!`)
				}
				path.cubicBezierTo(
					values[4],
					values[5],
					values[0],
					values[1],
					values[2],
					values[3]
				)
			}

			else if (command === 'c') {
				if (values.length !== 6) {
					throw new Error(`"c" command must have 6 values followed!`)
				}
				path.cubicBezierBy(
					values[4],
					values[5],
					values[0],
					values[1],
					values[2],
					values[3]
				)
			}

			else if (command === 'S') {
				if (values.length !== 4) {
					throw new Error(`"S" command must have 4 values followed!`)
				}

				let lastCurve = path.curves[path.curves.length - 1]
				if (!lastCurve || !(lastCurve instanceof CubicBezierCurve)) {
					throw new Error(`"S" command must follow a cubic curve!`)
				}

				let lastRelativeControlPoint2 = Vector.fromDiff(lastCurve.controlPoint2, lastCurve.endPoint)

				path.cubicBezierTo(
					values[2],
					values[3],
					lastCurve.endPoint.x - lastRelativeControlPoint2.x,
					lastCurve.endPoint.y - lastRelativeControlPoint2.y,
					values[0],
					values[1]
				)
			}

			else if (command === 's') {
				if (values.length !== 4) {
					throw new Error(`"s" command must have 4 values followed!`)
				}

				let lastCurve = path.curves[path.curves.length - 1]
				if (!lastCurve || !(lastCurve instanceof CubicBezierCurve)) {
					throw new Error(`"S" command must follow a cubic curve!`)
				}

				let lastRelativeControlPoint2 = Vector.fromDiff(lastCurve.controlPoint2, lastCurve.endPoint)

				path.cubicBezierBy(
					values[2],
					values[3],
					-lastRelativeControlPoint2.x,
					-lastRelativeControlPoint2.y,
					values[0],
					values[1]
				)
			}

			else if (command === 'Q') {
				if (values.length !== 4) {
					throw new Error(`"Q" command must have 4 values followed!`)
				}
				path.quadraticBezierTo(
					values[2],
					values[3],
					values[0],
					values[1]
				)
			}

			else if (command === 'q') {
				if (values.length !== 4) {
					throw new Error(`"q" command must have 4 values followed!`)
				}
				path.quadraticBezierBy(
					values[2],
					values[3],
					values[0],
					values[1]
				)
			}

			else if (command === 'T') {
				if (values.length !== 2) {
					throw new Error(`"T" command must have 2 values followed!`)
				}

				let lastCurve = path.curves[path.curves.length - 1]
				if (!lastCurve || !(lastCurve instanceof QuadraticBezierCurve)) {
					throw new Error(`"T" command must follow a quadratic curve!`)
				}

				let lastRelativeControlPoint = Vector.fromDiff(lastCurve.controlPoint, lastCurve.endPoint)

				path.quadraticBezierTo(
					values[0],
					values[1],
					lastCurve.endPoint.x - lastRelativeControlPoint.x,
					lastCurve.endPoint.y - lastRelativeControlPoint.y
				)
			}

			else if (command === 't') {
				if (values.length !== 2) {
					throw new Error(`"t" command must have 2 values followed!`)
				}

				let lastCurve = path.curves[path.curves.length - 1]
				if (!lastCurve || !(lastCurve instanceof QuadraticBezierCurve)) {
					throw new Error(`"t" command must follow a quadratic curve!`)
				}

				let lastRelativeControlPoint = Vector.fromDiff(lastCurve.controlPoint, lastCurve.endPoint)

				path.quadraticBezierBy(
					values[0],
					values[1],
					-lastRelativeControlPoint.x,
					-lastRelativeControlPoint.y
				)
			}

			else if (command === 'A') {
				if (values.length !== 7) {
					throw new Error(`"A" command must have 7 values followed!`)
				}

				if (values[0] === values[1]) {
					path.arcTo(
						values[5],
						values[6],
						values[0],
						values[3] as 0 | 1,
						values[4] as 0 | 1,
					)
				}
				else {
					path.ellipseTo(
						values[5],
						values[6],
						values[0],
						values[1],
						MathUtils.degreeToRadians(values[2]),
						values[3] as 0 | 1,
						values[4] as 0 | 1,
					)
				}
			}

			else if (command === 'a') {
				if (values.length !== 7) {
					throw new Error(`"a" command must have 7 values followed!`)
				}

				if (values[0] === values[1]) {
					path.arcBy(
						values[5],
						values[6],
						values[0],
						values[3] as 0 | 1,
						values[4] as 0 | 1,
					)
				}
				else {
					path.ellipseBy(
						values[5],
						values[6],
						values[0],
						values[1],
						MathUtils.degreeToRadians(values[2]),
						values[3] as 0 | 1,
						values[4] as 0 | 1,
					)
				}
			}

			else {
				throw new Error(`"${command}" is not a valid command!`)
			}
		}
		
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
			throw new Error(`No start point yet!`)
		}
	}

	/** End point. */
	get endPoint(): Readonly<Point> {
		if (this.curvePaths.length > 0) {
			return this.curvePaths[this.curvePaths.length - 1].endPoint
		}
		else {
			return this.startPoint
		}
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

	/** Get last curve path */
	private getEndCurvePath() {
		if (this.curvePaths.length === 0) {
			throw new Error(`Must have a curve path firstly!`)
		}

		return this.curvePaths[this.curvePaths.length - 1]
	}

	/** Begin a new subpath at the specified point. */
	moveTo(x: number, y: number) {
		let path = new CurvePath()

		path.addCurveData({
			type: CurveType.MoveTo,
			x,
			y,
		})

		this.addCurvePath(path)
	}

	/** Draw a line to target position. */
	lineTo(x: number, y: number) {
		let path = this.getEndCurvePath()
		path.lineTo(x, y)
	}

	/** Draw a line by a relative position, based on shifting current position. */
	lineBy(dx: number, dy: number) {
		let path = this.getEndCurvePath()
		path.lineBy(dx, dy)
	}

	/** Draw a horizontal line to target position. */
	hLineTo(x: number) {
		let path = this.getEndCurvePath()
		path.hLineTo(x)
	}

	/** Draw a horizontal line by a relative position, based on shifting current position. */
	hLineBy(dx: number) {
		let path = this.getEndCurvePath()
		path.hLineTo(dx)
	}

	/** Draw a vertical line to target position. */
	vLineTo(y: number) {
		let path = this.getEndCurvePath()
		path.vLineTo(y)
	}

	/** Draw a vertical line by a relative position, based on shifting current position. */
	vLineBy(dy: number) {
		let path = this.getEndCurvePath()
		path.vLineBy(dy)
	}

	/** Draw an arc to target position. */
	arcTo(
		x: number,
		y: number,
		r: number,
		largeArcFlag: 0 | 1,
		clockwiseFlag: 0 | 1
	) {
		let path = this.getEndCurvePath()
		path.arcTo(x, y, r, largeArcFlag, clockwiseFlag)
	}

	/** Draw an arc by a relative position, based on shifting current position. */
	arcBy(
		dx: number,
		dy: number,
		r: number,
		largeArcFlag: 0 | 1,
		clockwiseFlag: 0 | 1
	) {
		let path = this.getEndCurvePath()
		path.arcTo(dx, dy, r, largeArcFlag, clockwiseFlag)
	}

	/** Draw an ellipse to target position. */
	ellipseTo(
		x: number,
		y: number,
		rx: number,
		ry: number,
		xAxisAngle: number,
		largeArcFlag: 0 | 1,
		clockwiseFlag: 0 | 1
	) {
		let path = this.getEndCurvePath()
		path.ellipseTo(x, y, rx, ry, xAxisAngle, largeArcFlag, clockwiseFlag)
	}

	/** Draw an ellipse by a relative position, based on shifting current position. */
	ellipseBy(
		dx: number,
		dy: number,
		rx: number,
		ry: number,
		xAxisAngle: number,
		largeArcFlag: 0 | 1,
		clockwiseFlag: 0 | 1
	) {
		let path = this.getEndCurvePath()
		path.ellipseBy(dx, dy, rx, ry, xAxisAngle, largeArcFlag, clockwiseFlag)
	}

	/** Draw a quadratic bezier to target position. */
	quadraticBezierTo(
		x: number,
		y: number,
		cx: number,
		cy: number
	) {
		let path = this.getEndCurvePath()
		path.quadraticBezierTo(x, y, cx, cy)
	}

	/** Draw a quadratic bezier by a relative position, based on shifting current position. */
	quadraticBezierBy(
		dx: number,
		dy: number,
		dcx: number,
		dcy: number
	) {
		let path = this.getEndCurvePath()
		path.quadraticBezierTo(dx, dy, dcx, dcy)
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
		let path = this.getEndCurvePath()
		path.cubicBezierTo(x, y, cx1, cy1, cx2, cy2)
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
		let path = this.getEndCurvePath()
		path.cubicBezierBy(dx, dy, dcx1, dcy1, dcx2, dcy2)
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

	/** Append commands, starting a new subpath for each move. */
	addCurveDataList(dataList: readonly CurveData[]) {
		for (let data of dataList) {
			this.addCurveData(data)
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
			pathData.push(...path.toJSON())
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

		return isFilled(winding, fillRule)
	}

	/** A native fallback must test the complete compound path. */
	$supportsStrokeHit(style: StrokeHitOptions) {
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
