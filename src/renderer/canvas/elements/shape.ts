import type {Matrix} from 'ff-kit'
import type {Shape} from '../../../elements'
import {isTapered} from '../../helpers/shape'
import type {CanvasResources} from '../canvas-resources'


/** A tapered path's final outline already includes all dash, join and cap geometry. */
export function paintShape(
	context: CanvasRenderingContext2D,
	shape: Shape,
	view: Matrix,
	transform: Matrix,
	resources: CanvasResources
) {
	let path = resources.pathEntry(shape, view)?.path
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
			context.strokeStyle = stroke
			applyStroke(context, shape)
			context.stroke(path)
		}
	}
}


/** Keep painting and native stroke picking identical. */
export function applyStroke(context: CanvasRenderingContext2D, shape: Shape) {
	context.lineWidth = shape.strokeWidth
	context.lineCap = shape.strokeLineCap
	context.lineJoin = shape.strokeLineJoin
	context.miterLimit = shape.strokeMiterLimit
	context.setLineDash([...shape.strokeDashArray])
	context.lineDashOffset = shape.strokeDashOffset
}
