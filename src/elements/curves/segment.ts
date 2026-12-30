import {CurvePath} from '../../geometry'
import type {PaintSource} from '../shapes/shape'
import {GeneratedPath} from './generated-path'


/** A single open curve with two endpoints. */
export abstract class Segment extends GeneratedPath {

	constructor(x1 = 0, y1 = 0, x2 = 0, y2 = 0, stroke: PaintSource = 'black') {
		super(null, stroke)
		this._x1 = x1
		this._y1 = y1
		this._x2 = x2
		this._y2 = y2
	}

	/** Start point on the x axis. */
	private _x1: number

	get x1(): number {
		this.trackGeometry()
		return this._x1
	}

	set x1(value: number) {
		if (this._x1 !== value) {
			this._x1 = value
			this.invalidateSource()
		}
	}

	/** Start point on the y axis. */
	private _y1: number

	get y1(): number {
		this.trackGeometry()
		return this._y1
	}

	set y1(value: number) {
		if (this._y1 !== value) {
			this._y1 = value
			this.invalidateSource()
		}
	}

	/** End point on the x axis. */
	private _x2: number

	get x2(): number {
		this.trackGeometry()
		return this._x2
	}

	set x2(value: number) {
		if (this._x2 !== value) {
			this._x2 = value
			this.invalidateSource()
		}
	}

	/** End point on the y axis. */
	private _y2: number

	get y2(): number {
		this.trackGeometry()
		return this._y2
	}

	set y2(value: number) {
		if (this._y2 !== value) {
			this._y2 = value
			this.invalidateSource()
		}
	}

	/** Commit both endpoints as one geometry change, preserving controls and arc options. */
	setEndpoints(x1: number, y1: number, x2: number, y2: number) {
		if (this._x1 !== x1 || this._y1 !== y1 || this._x2 !== x2 || this._y2 !== y2) {
			this._x1 = x1
			this._y1 = y1
			this._x2 = x2
			this._y2 = y2
			this.invalidateSource()
		}
	}

	/** All segments start at the first endpoint. */
	protected override createSource(): CurvePath {
		let path = new CurvePath()
		path.moveTo(this.x1, this.y1)
		this.drawTo(path)
		
		return path
	}

	/** Add the segment ending at the second endpoint. */
	protected abstract drawTo(path: CurvePath): void
}
