import {PaintElementType} from '../../core/paint-types'
import type {CurvePath} from '../../geometry'
import {Segment} from './segment'


/** A straight segment between two local points. */
export class Line extends Segment {

	static {
		this.defineElementType(PaintElementType.Line)
	}

	/** Connect the endpoints directly. */
	protected override drawTo(path: CurvePath) {
		path.lineTo(this.x2, this.y2)
	}
}
