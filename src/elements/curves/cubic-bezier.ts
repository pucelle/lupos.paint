import {type Box, Point} from 'ff-kit'
import {PaintElementType} from '../../core/paint-types'
import {CubicBezierCurve, type CurvePath} from '../../geometry'
import type {PaintSource} from '../shapes/shape'
import {Segment} from './segment'


/** A cubic Bézier segment with two control points. */
export class CubicBezier extends Segment {

	static {
		this.defineElementType(PaintElementType.CubicBezier)
	}

	constructor(
		x1 = 0, y1 = 0,
		x2 = 0, y2 = 0,
		cx1 = 0, cy1 = 0,
		cx2 = 0, cy2 = 0,
		stroke: PaintSource = 'black'
	) {
		super(x1, y1, x2, y2, stroke)
		this._cx1 = cx1
		this._cy1 = cy1
		this._cx2 = cx2
		this._cy2 = cy2
	}

	/** First control point on the x axis. */
	private _cx1: number

	get cx1(): number {
		this.trackGeometry()
		return this._cx1
	}

	set cx1(value: number) {
		if (this._cx1 !== value) {
			this._cx1 = value
			this.invalidateSource()
		}
	}

	/** First control point on the y axis. */
	private _cy1: number

	get cy1(): number {
		this.trackGeometry()
		return this._cy1
	}

	set cy1(value: number) {
		if (this._cy1 !== value) {
			this._cy1 = value
			this.invalidateSource()
		}
	}

	/** Second control point on the x axis. */
	private _cx2: number

	get cx2(): number {
		this.trackGeometry()
		return this._cx2
	}

	set cx2(value: number) {
		if (this._cx2 !== value) {
			this._cx2 = value
			this.invalidateSource()
		}
	}

	/** Second control point on the y axis. */
	private _cy2: number

	get cy2(): number {
		this.trackGeometry()
		return this._cy2
	}

	set cy2(value: number) {
		if (this._cy2 !== value) {
			this._cy2 = value
			this.invalidateSource()
		}
	}

	/** Use the curve's exact extrema without materializing an editable path. */
	protected override measure(): Box | null {
		if (this.constructor !== CubicBezier || !this.canMeasureSource) {
			return super.measure()
		}

		let curve = new CubicBezierCurve(
			new Point(this.x1, this.y1),
			new Point(this.x2, this.y2),
			new Point(this.cx1, this.cy1),
			new Point(this.cx2, this.cy2),
		)
		
		return curve.getBox().clone()
	}

	/** Pass the endpoint before the control coordinates, as in CurvePath. */
	protected override drawTo(path: CurvePath) {
		path.cubicBezierTo(this.x2, this.y2, this.cx1, this.cy1, this.cx2, this.cy2)
	}
}
