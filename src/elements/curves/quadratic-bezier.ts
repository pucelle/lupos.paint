import {type Box, Point} from 'ff-kit'
import {PaintElementType} from '../../core/paint-types'
import {QuadraticBezierCurve, type CurvePath} from '../../geometry'
import type {PaintSource} from '../shapes/shape'
import {Segment} from './segment'


/** A quadratic Bézier segment with one control point. */
export class QuadraticBezier extends Segment {

	static {
		this.defineElementType(PaintElementType.QuadraticBezier)
	}

	constructor(
		x1 = 0, y1 = 0,
		x2 = 0, y2 = 0,
		cx = 0, cy = 0,
		stroke: PaintSource = 'black'
	) {
		super(x1, y1, x2, y2, stroke)
		this._cx = cx
		this._cy = cy
	}

	/** Control point on the x axis. */
	private _cx: number

	get cx(): number {
		this.trackGeometry()
		return this._cx
	}

	set cx(value: number) {
		if (this._cx !== value) {
			this._cx = value
			this.invalidateSource()
		}
	}

	/** Control point on the y axis. */
	private _cy: number

	get cy(): number {
		this.trackGeometry()
		return this._cy
	}

	set cy(value: number) {
		if (this._cy !== value) {
			this._cy = value
			this.invalidateSource()
		}
	}

	/** Use the curve's exact extrema without materializing an editable path. */
	protected override measure(): Box | null {
		if (this.constructor !== QuadraticBezier || !this.canMeasureSource) {
			return super.measure()
		}

		let curve = new QuadraticBezierCurve(
			new Point(this.x1, this.y1),
			new Point(this.x2, this.y2),
			new Point(this.cx, this.cy),
		)
		
		return curve.getBox().clone()
	}

	/** Pass the endpoint before the control coordinates, as in CurvePath. */
	protected override drawTo(path: CurvePath) {
		path.quadraticBezierTo(this.x2, this.y2, this.cx, this.cy)
	}
}
