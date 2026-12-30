import {PaintElementType} from '../../core/paint-types'
import {Box} from 'ff-kit'
import {CurvePath} from '../../geometry'
import {PaintSource, Shape} from './shape'


/** Center and rotation shared by the analytic bounds and the two half arcs. */
export abstract class CenteredShape extends Shape<CurvePath> {

	/** Center on the local x axis. */
	private _cx: number = 0

	get cx(): number {
		this.trackGeometry()
		return this._cx
	}

	set cx(value: number) {
		if (this._cx !== value) {
			this._cx = value
			this.invalidateGeometry()
		}
	}

	/** Center on the local y axis. */
	private _cy: number = 0

	get cy(): number {
		this.trackGeometry()
		return this._cy
	}

	set cy(value: number) {
		if (this._cy !== value) {
			this._cy = value
			this.invalidateGeometry()
		}
	}

	/** Build opposing endpoints along the rotated major axis. */
	protected makeEllipse(rx: number, ry: number, angle: number): CurvePath {
		let path = new CurvePath()
		let dx = rx * Math.cos(angle)
		let dy = rx * Math.sin(angle)

		if (rx > 0 && ry > 0) {
			path.moveTo(this.cx + dx, this.cy + dy)
			path.ellipseTo(this.cx - dx, this.cy - dy, rx, ry, angle, 0, 1)
			path.ellipseTo(this.cx + dx, this.cy + dy, rx, ry, angle, 0, 1)
			path.closePath()
		}

		return path
	}

	/** Measure without constructing a path. */
	protected centeredBox(x: number, y: number): Box {
		return new Box(this.cx - x, this.cy - y, x * 2, y * 2)
	}
}


/** An ellipse rotated about its own center. */
export class Ellipse extends CenteredShape {

	static {
		this.defineElementType(PaintElementType.Ellipse)
	}

	constructor(rx = 0, ry = 0, fill: PaintSource = 'black') {
		super(fill)
		this.rx = rx
		this.ry = ry
	}

	/** Radius along the rotated x axis. */
	private _rx: number = 0

	get rx(): number {
		this.trackGeometry()
		return this._rx
	}

	set rx(value: number) {
		if (this._rx !== value) {
			this._rx = value
			this.invalidateGeometry()
		}
	}

	/** Radius along the rotated y axis. */
	private _ry: number = 0

	get ry(): number {
		this.trackGeometry()
		return this._ry
	}

	set ry(value: number) {
		if (this._ry !== value) {
			this._ry = value
			this.invalidateGeometry()
		}
	}

	/** Clockwise rotation in radians. */
	private _xAxisAngle: number = 0

	get xAxisAngle(): number {
		this.trackGeometry()
		return this._xAxisAngle
	}

	set xAxisAngle(value: number) {
		if (this._xAxisAngle !== value) {
			this._xAxisAngle = value
			this.invalidateGeometry()
		}
	}

	/** Local extrema of the rotated ellipse. */
	protected override measure(): Box | null {
		if (this.rx <= 0 || this.ry <= 0) {
			return null
		}

		let cos = Math.cos(this.xAxisAngle)
		let sin = Math.sin(this.xAxisAngle)
		
		return this.centeredBox(Math.hypot(this.rx * cos, this.ry * sin), Math.hypot(this.rx * sin, this.ry * cos))
	}

	/** Generate the curve only when a renderer requests it. */
	protected override createPath(): CurvePath {
		return this.makeEllipse(this.rx, this.ry, this.xAxisAngle)
	}
}
