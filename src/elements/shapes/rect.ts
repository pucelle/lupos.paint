import {PaintElementType} from '../../core/paint-types'
import {Box} from 'ff-kit'
import {CurvePath} from '../../geometry'
import {PaintSource, Shape} from './shape'


/** A filled rectangle with its origin at the top left. */
export class Rect extends Shape<CurvePath> {

	static {
		this.defineElementType(PaintElementType.Rect)
	}

	/** Width in scene units before transforms. */
	private rectWidth: number

	/** Height in scene units before transforms. */
	private rectHeight: number

	constructor(width = 0, height = 0, fill: PaintSource = 'black') {
		super(fill)
		this.rectWidth = width
		this.rectHeight = height
	}

	/** Intrinsic width. */
	get width() {
		return this.rectWidth
	}

	set width(value: number) {
		if (value !== this.rectWidth) {
			this.rectWidth = value
			this.invalidateGeometry()
		}
	}

	/** Intrinsic height. */
	get height() {
		return this.rectHeight
	}

	set height(value: number) {
		if (value !== this.rectHeight) {
			this.rectHeight = value
			this.invalidateGeometry()
		}
	}

	/** Horizontal corner radius. */
	private _rx: number = 0

	get rx(): number {
		return this._rx
	}

	set rx(value: number) {
		if (this._rx !== value) {
			this._rx = value
			this.invalidateGeometry()
		}
	}

	/** Vertical corner radius. */
	private _ry: number = 0

	get ry(): number {
		return this._ry
	}

	set ry(value: number) {
		if (this._ry !== value) {
			this._ry = value
			this.invalidateGeometry()
		}
	}

	/** Share radius normalization between the curve and native drawing backends. */
	get cornerRadii() {
		let rx = Math.max(0, Math.min(this.rx || this.ry, this.width / 2))
		let ry = Math.max(0, Math.min(this.ry || this.rx, this.height / 2))
		
		return rx && ry ? {rx, ry} : {rx: 0, ry: 0}
	}

	/** Round corners using at most half of either edge. */
	protected override createPath() {
		let path = new CurvePath()
		let {width, height} = this
		let {rx, ry} = this.cornerRadii

		if (rx && ry) {
			path.moveTo(rx, 0)
			path.lineTo(width - rx, 0)
			path.ellipseTo(width, ry, rx, ry, 0, 0, 1)
			path.lineTo(width, height - ry)
			path.ellipseTo(width - rx, height, rx, ry, 0, 0, 1)
			path.lineTo(rx, height)
			path.ellipseTo(0, height - ry, rx, ry, 0, 0, 1)
			path.lineTo(0, ry)
			path.ellipseTo(rx, 0, rx, ry, 0, 0, 1)
		}
		else {
			path.moveTo(0, 0)
			path.lineTo(width, 0)
			path.lineTo(width, height)
			path.lineTo(0, height)
		}

		path.closePath()
		return path
	}

	/** Natural bounds in local coordinates. */
	protected override measure() {
		return new Box(0, 0, this.width, this.height)
	}
}
