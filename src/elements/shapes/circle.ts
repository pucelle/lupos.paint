import type {Box} from 'ff-kit'
import type {CurvePath} from '../../geometry'
import {PaintElementType} from '../../core/paint-types'
import {CenteredShape} from './ellipse'
import type {PaintSource} from './shape'


/** A circle with a single radius in local coordinates. */
export class Circle extends CenteredShape {

	static {
		this.defineElementType(PaintElementType.Circle)
	}

	constructor(r = 0, fill: PaintSource = 'black') {
		super(fill)
		this.r = r
	}

	/** Radius of the circle. */
	private _r: number = 0

	get r(): number {
		this.trackGeometry()
		return this._r
	}

	set r(value: number) {
		if (this._r !== value) {
			this._r = value
			this.invalidateGeometry()
		}
	}

	/** Natural bounds independent of stroke properties. */
	protected override measure(): Box | null {
		return this.r > 0
			? this.centeredBox(this.r, this.r)
			: null
	}

	/** The same curve representation as an ellipse with equal radii. */
	protected override createPath(): CurvePath {
		return this.makeEllipse(this.r, this.r, 0)
	}
}
