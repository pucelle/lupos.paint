import {PaintResourceType} from '../core/paint-types'
import {Gradient} from './gradient'


/** A linear gradient between two local points. */
export class LinearGradient extends Gradient {

	/** Built-in renderer type. */
	override get resourceType(): PaintResourceType {
		return PaintResourceType.LinearGradient
	}

	/** Start x. */
	private _x1: number = 0

	get x1(): number {
		return this._x1
	}

	set x1(value: number) {
		if (this._x1 !== value) {
			this._x1 = value
			this.invalidate()
		}
	}

	/** Start y. */
	private _y1: number = 0

	get y1(): number {
		return this._y1
	}

	set y1(value: number) {
		if (this._y1 !== value) {
			this._y1 = value
			this.invalidate()
		}
	}

	/** End x. */
	private _x2: number = 1

	get x2(): number {
		return this._x2
	}

	set x2(value: number) {
		if (this._x2 !== value) {
			this._x2 = value
			this.invalidate()
		}
	}

	/** End y. */
	private _y2: number = 0

	get y2(): number {
		return this._y2
	}

	set y2(value: number) {
		if (this._y2 !== value) {
			this._y2 = value
			this.invalidate()
		}
	}
}
