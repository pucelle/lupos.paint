import {Box} from 'ff-kit'
import {PaintElementType} from '../../core/paint-types'
import type {CurvePath} from '../../geometry'
import type {Shape} from '../shapes/shape'
import {Segment} from './segment'


/** A straight segment between two local points. */
export class Line extends Segment {

	static {
		this.defineElementType(PaintElementType.Line)
	}

	/** @internal Whether both renderers can draw the line directly from its endpoints. */
	static canDrawEndpoints(shape: Shape): shape is Line {
		return shape instanceof Line
			&& shape.constructor === Line
			&& shape.transitionReveal === 1
			&& !shape.reshape
			&& !shape.generated
	}

	/** An unshaped line reaches both coordinate extrema at its endpoints. */
	protected override measure(): Box | null {
		if (this.constructor !== Line || !this.canMeasureSource) {
			return super.measure()
		}

		let {x1, y1, x2, y2} = this
		return new Box(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1))
	}

	/** Connect the endpoints directly. */
	protected override drawTo(path: CurvePath) {
		path.lineTo(this.x2, this.y2)
	}
}
