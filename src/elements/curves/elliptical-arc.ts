import {PaintElementType} from '../../core/paint-types'
import type {CurvePath} from '../../geometry'
import type {PaintSource} from '../shapes/shape'
import {ArcSegment} from './arc'


/** An elliptical arc with independently sized, rotated axes. */
export class EllipticalArc extends ArcSegment {

	static {
		this.defineElementType(PaintElementType.EllipticalArc)
	}

	constructor(
		x1 = 0, y1 = 0,
		x2 = 0, y2 = 0,
		rx = 0, ry = 0,
		xAxisAngle = 0,
		largeArcFlag: 0 | 1 = 1,
		clockwiseFlag: 0 | 1 = 1,
		stroke: PaintSource = 'black'
	) {
		super(x1, y1, x2, y2, largeArcFlag, clockwiseFlag, stroke)
		this._rx = rx
		this._ry = ry
		this._xAxisAngle = xAxisAngle
	}

	/** Requested radius along the rotated x axis. */
	private _rx: number

	get rx(): number {
		this.trackGeometry()
		return this._rx
	}

	set rx(value: number) {
		if (this._rx !== value) {
			this._rx = value
			this.invalidateSource()
		}
	}

	/** Requested radius along the rotated y axis. */
	private _ry: number

	get ry(): number {
		this.trackGeometry()
		return this._ry
	}

	set ry(value: number) {
		if (this._ry !== value) {
			this._ry = value
			this.invalidateSource()
		}
	}

	/** Clockwise axis rotation in radians. */
	private _xAxisAngle: number

	get xAxisAngle(): number {
		this.trackGeometry()
		return this._xAxisAngle
	}

	set xAxisAngle(value: number) {
		if (this._xAxisAngle !== value) {
			this._xAxisAngle = value
			this.invalidateSource()
		}
	}

	/** Preserve the axis ratio when fitting the arc. */
	protected override drawTo(path: CurvePath) {
		path.ellipseTo(
			this.x2, this.y2,
			this.rx, this.ry,
			this.xAxisAngle, this.largeArcFlag, this.clockwiseFlag
		)
	}
}
