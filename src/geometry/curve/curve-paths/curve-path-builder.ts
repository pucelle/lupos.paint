import type {Point} from 'ff-kit'
import {CurveType, type CurveData} from '../types'


/**
 * Represents a builder that converts drawing commands
 * to absolute segments for simple or compound paths.
 */
export abstract class CurvePathBuilder {

	/**
	 * Creates a path from absolute commands, or returns `null` for an empty list.
	 * The first command must be a move.
	 */
	protected static buildPath<T extends CurvePathBuilder>(
		Path: new () => T,
		data: readonly CurveData[]
	): T | null {
		if (!data.length) {
			return null
		}

		if (data[0].type !== CurveType.MoveTo) {
			throw new Error('Curve data must start with a move.')
		}

		let path = new Path()
		path.addCurveDataList(data)

		return path
	}

	/** Returns whether the winding satisfies the fill rule. */
	protected static isFilled(winding: number, fillRule: 'nonzero' | 'evenodd'): boolean {
		return fillRule === 'nonzero' ? winding !== 0 : winding % 2 !== 0
	}

	/** The current position in the active subpath. */
	abstract get endPoint(): Readonly<Point>

	/** Appends an absolute drawing command to the path. */
	abstract addCurveData(data: CurveData): void

	/** Appends serialized commands in order, including moves and closing commands. */
	addCurveDataList(dataList: readonly CurveData[]) {
		for (let data of dataList) {
			this.addCurveData(data)
		}
	}

	/** Draws a line from the current position to `(x, y)`. */
	lineTo(x: number, y: number) {
		this.addCurveData({type: CurveType.LineTo, x, y})
	}

	/** Draws a line to the current position offset by `dx` and `dy`. */
	lineBy(dx: number, dy: number) {
		let {x, y} = this.endPoint
		this.lineTo(x + dx, y + dy)
	}

	/** Draws a horizontal line to `x` at the current y-coordinate. */
	hLineTo(x: number) {
		this.lineTo(x, this.endPoint.y)
	}

	/** Draws a horizontal line by offsetting the current x-coordinate by `dx`. */
	hLineBy(dx: number) {
		this.lineBy(dx, 0)
	}

	/** Draws a vertical line to `y` at the current x-coordinate. */
	vLineTo(y: number) {
		this.lineTo(this.endPoint.x, y)
	}

	/** Draws a vertical line by offsetting the current y-coordinate by `dy`. */
	vLineBy(dy: number) {
		this.lineBy(0, dy)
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

	/** Draw an arc relative to the current position. */
	arcBy(
		dx: number,
		dy: number,
		r: number,
		largeArcFlag: 0 | 1 = 1,
		clockwiseFlag: 0 | 1 = 1
	) {
		let {x, y} = this.endPoint
		this.arcTo(x + dx, y + dy, r, largeArcFlag, clockwiseFlag)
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

	/** Draw an ellipse relative to the current position. */
	ellipseBy(
		dx: number,
		dy: number,
		rx: number,
		ry: number,
		xAxisAngle: number = 0,
		largeArcFlag: 0 | 1 = 1,
		clockwiseFlag: 0 | 1 = 1
	) {
		let {x, y} = this.endPoint
		this.ellipseTo(x + dx, y + dy, rx, ry, xAxisAngle, largeArcFlag, clockwiseFlag)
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

	/** Draw a quadratic bezier relative to the current position. */
	quadraticBezierBy(
		dx: number,
		dy: number,
		dcx: number,
		dcy: number
	) {
		let {x, y} = this.endPoint
		this.quadraticBezierTo(x + dx, y + dy, x + dcx, y + dcy)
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

	/** Draw a cubic bezier relative to the current position. */
	cubicBezierBy(
		dx: number,
		dy: number,
		dcx1: number,
		dcy1: number,
		dcx2: number,
		dcy2: number
	) {
		let {x, y} = this.endPoint
		this.cubicBezierTo(x + dx, y + dy, x + dcx1, y + dcy1, x + dcx2, y + dcy2)
	}
}
