import type {Matrix} from 'ff-kit'
import type {Shape} from '../../../elements'
import {isTapered} from '../../helpers/shape'
import type {CanvasResources} from '../canvas-resources'


/** State shared by consecutive simple draws within a single canvas frame. */
export interface CanvasDrawState {

	/** Last matrix applied to this context. */
	transform: Readonly<Matrix>

	/** Last solid undashed stroke whose style remains active. */
	stroke?: Shape
}


/** A tapered path's final outline already includes all dash, join and cap geometry. */
export function paintShape(
	context: CanvasRenderingContext2D,
	shape: Shape,
	view: Matrix,
	transform: Matrix,
	resources: CanvasResources,
	state?: CanvasDrawState
) {
	let path = resources.pathEntry(shape, view, transform)?.path
	if (!path) {
		return
	}

	let tapered = isTapered(shape)
	let fill = resources.paint(context, tapered ? shape.stroke : shape.fill, transform)
	if (fill) {
		context.globalAlpha = tapered ? shape.strokeOpacity : shape.fillOpacity
		context.fillStyle = fill
		context.fill(path, shape.fillRule)
	}

	if (!tapered && shape.stroke && shape.strokeWidth > 0) {
		let stroke = resources.paint(context, shape.stroke, transform)
		if (stroke) {
			context.globalAlpha = shape.strokeOpacity

			let previous = state?.stroke
			if (!previous || previous.stroke !== stroke) {
				context.strokeStyle = stroke
			}

			if (!previous || previous.strokeWidth !== shape.strokeWidth
				|| previous.strokeLineCap !== shape.strokeLineCap
				|| previous.strokeLineJoin !== shape.strokeLineJoin
				|| previous.strokeMiterLimit !== shape.strokeMiterLimit
			) {
				applyStroke(context, shape, !!previous)
			}

			if (state) {
				state.stroke = shape
			}
			
			context.stroke(path)
		}
	}
}


/** Keep painting and native stroke picking identical. */
export function applyStroke(context: CanvasRenderingContext2D, shape: Shape, solidActive = false) {
	context.lineWidth = shape.strokeWidth
	context.lineCap = shape.strokeLineCap
	context.lineJoin = shape.strokeLineJoin
	context.miterLimit = shape.strokeMiterLimit

	// Canvas copies the dash pattern, so a frozen array is safe to pass directly.
	if (!solidActive) {
		context.setLineDash(shape.strokeDashArray as number[])
		context.lineDashOffset = shape.strokeDashOffset
	}
}
