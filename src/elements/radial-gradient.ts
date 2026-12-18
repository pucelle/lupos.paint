import {PaintResourceType} from '../core/paint-types'
import {Gradient} from './gradient'


/** A radial gradient interpolating between two circles. */
export class RadialGradient extends Gradient {

	/** Built-in renderer type. */
	override get resourceType(): PaintResourceType {
		return PaintResourceType.RadialGradient
	}

	/** End center x. */
	private _cx: number = 0

	get cx(): number {
		return this._cx
	}

	set cx(value: number) {
		if (this._cx !== value) {
			this._cx = value
			this.invalidate()
		}
	}

	/** End center y. */
	private _cy: number = 0

	get cy(): number {
		return this._cy
	}

	set cy(value: number) {
		if (this._cy !== value) {
			this._cy = value
			this.invalidate()
		}
	}

	/** End radius. */
	private _r: number = 1

	get r(): number {
		return this._r
	}

	set r(value: number) {
		if (this._r !== value) {
			this._r = value
			this.invalidate()
		}
	}

	/** Start center x. */
	private _fx: number = 0

	get fx(): number {
		return this._fx
	}

	set fx(value: number) {
		if (this._fx !== value) {
			this._fx = value
			this.invalidate()
		}
	}

	/** Start center y. */
	private _fy: number = 0

	get fy(): number {
		return this._fy
	}

	set fy(value: number) {
		if (this._fy !== value) {
			this._fy = value
			this.invalidate()
		}
	}

	/** Start radius. */
	private _fr: number = 0

	get fr(): number {
		return this._fr
	}

	set fr(value: number) {
		if (this._fr !== value) {
			this._fr = value
			this.invalidate()
		}
	}
}
