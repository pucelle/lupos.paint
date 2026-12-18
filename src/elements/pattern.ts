import {PaintResourceType} from '../core/paint-types'
import {ContentResource} from './content-resource'


/** A repeating tile. Tile dimensions are independent of the consumer's layout. */
export class Pattern extends ContentResource {

	/** Built-in renderer type. */
	override get resourceType(): PaintResourceType {
		return PaintResourceType.Pattern
	}

	/** Horizontal origin of the tile. */
	private _x: number = 0

	get x(): number {
		return this._x
	}

	set x(value: number) {
		if (this._x !== value) {
			this._x = value
			this.invalidate()
		}
	}

	/** Vertical origin of the tile. */
	private _y: number = 0

	get y(): number {
		return this._y
	}

	set y(value: number) {
		if (this._y !== value) {
			this._y = value
			this.invalidate()
		}
	}

	/** Tile width in local units. */
	private _width: number = 0

	get width(): number {
		return this._width
	}

	set width(value: number) {
		if (this._width !== value) {
			this._width = value
			this.invalidate()
		}
	}

	/** Tile height in local units. */
	private _height: number = 0

	get height(): number {
		return this._height
	}

	set height(value: number) {
		if (this._height !== value) {
			this._height = value
			this.invalidate()
		}
	}
}
