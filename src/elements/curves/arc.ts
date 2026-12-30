import {PaintElementType} from '../../core/paint-types'
import type {CurvePath} from '../../geometry'
import type {PaintSource} from '../shapes/shape'
import {Segment} from './segment'


/** Endpoint-based arcs use the same sweep flags as CurvePath. */
export abstract class ArcSegment extends Segment {

	constructor(
		x1: number, y1: number,
		x2: number, y2: number,
		largeArcFlag: 0 | 1,
		clockwiseFlag: 0 | 1,
		stroke: PaintSource
	) {
		super(x1, y1, x2, y2, stroke)
		this._largeArcFlag = largeArcFlag
		this._clockwiseFlag = clockwiseFlag
	}

	/** Choose the sweep greater than half a turn. */
	private _largeArcFlag: 0 | 1

	get largeArcFlag(): 0 | 1 {
		this.trackGeometry()
		return this._largeArcFlag
	}

	set largeArcFlag(value: 0 | 1) {
		if (this._largeArcFlag !== value) {
			this._largeArcFlag = value
			this.invalidateSource()
		}
	}

	/** Sweep clockwise in local coordinates. */
	private _clockwiseFlag: 0 | 1

	get clockwiseFlag(): 0 | 1 {
		this.trackGeometry()
		return this._clockwiseFlag
	}

	set clockwiseFlag(value: 0 | 1) {
		if (this._clockwiseFlag !== value) {
			this._clockwiseFlag = value
			this.invalidateSource()
		}
	}

	/** Fit the radii to the endpoints without changing the authored values. */
	protected drawArc(path: CurvePath, rx: number, ry = rx, xAxisAngle?: number) {
		let dx = this.x2 - this.x1
		let dy = this.y2 - this.y1
		if (dx === 0 && dy === 0) {
			return
		}

		if (rx <= 0 || ry <= 0) {
			path.lineTo(this.x2, this.y2)
			return
		}

		if (xAxisAngle === undefined) {
			let radius = Math.max(rx, Math.hypot(dx, dy) / 2)
			path.arcTo(this.x2, this.y2, radius, this.largeArcFlag, this.clockwiseFlag)
		}
		else {

			// In unit-circle coordinates the chord can span at most two radii.
			let cos = Math.cos(xAxisAngle)
			let sin = Math.sin(xAxisAngle)
			let x = (dx * cos + dy * sin) / rx
			let y = (dy * cos - dx * sin) / ry
			let scale = Math.max(1, Math.hypot(x, y) / 2)

			path.ellipseTo(
				this.x2, this.y2,
				rx * scale, ry * scale,
				xAxisAngle, this.largeArcFlag, this.clockwiseFlag
			)
		}
	}
}


/** A circular arc between two endpoints. */
export class Arc extends ArcSegment {

	static {
		this.defineElementType(PaintElementType.Arc)
	}

	constructor(
		x1 = 0, y1 = 0,
		x2 = 0, y2 = 0,
		r = 0,
		largeArcFlag: 0 | 1 = 1,
		clockwiseFlag: 0 | 1 = 1,
		stroke: PaintSource = 'black'
	) {
		super(x1, y1, x2, y2, largeArcFlag, clockwiseFlag, stroke)
		this._r = r
	}

	/** Requested radius in local units. */
	private _r: number

	get r(): number {
		this.trackGeometry()
		return this._r
	}

	set r(value: number) {
		if (this._r !== value) {
			this._r = value
			this.invalidateSource()
		}
	}

	/** Keep circular arcs as ArcCurve segments. */
	protected override drawTo(path: CurvePath) {
		this.drawArc(path, this.r)
	}
}
