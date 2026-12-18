import type {MatrixLike} from 'ff-kit'
import {PaintDirty} from '../../../core'
import type {Shape} from '../../../elements'
import {getShapeRenderPath, isTapered} from '../../helpers/shape'
import {setAttribute} from '../helpers/attributes'
import type {SVGResources} from '../svg-resources'


/** Keep primitive geometry native and serialize all other curves through the geometry API. */
export function updateShape(
	el: SVGElement,
	shape: Shape,
	flags: PaintDirty,
	resources: SVGResources,
	view: MatrixLike
) {
	let tapered = isTapered(shape)
	if (flags & (PaintDirty.Geometry | PaintDirty.RenderGeometry) || tapered && flags & (PaintDirty.Transform | PaintDirty.Style)) {
		if (shape.isRect()) {
			let {rx, ry} = shape.cornerRadii
			setAttribute(el, 'width', Math.max(0, shape.width))
			setAttribute(el, 'height', Math.max(0, shape.height))
			setAttribute(el, 'rx', rx || null)
			setAttribute(el, 'ry', ry || null)
		}
		else if (shape.isCircle()) {
			setAttribute(el, 'cx', shape.cx)
			setAttribute(el, 'cy', shape.cy)
			setAttribute(el, 'r', Math.max(0, shape.r))
		}
		else {
			let path = getShapeRenderPath(shape, view)
			setAttribute(el, 'd', path?.toSVGPathD() ?? '')
		}
	}

	// Reshaping can switch the roles of fill and stroke without a style mutation.
	if (flags & PaintDirty.Style || shape.isPath() && flags & PaintDirty.Geometry) {
		updatePaint(el, shape, resources, tapered)
	}
}


/** Write disabled fills explicitly since the native SVG default is black. */
function updatePaint(el: SVGElement, shape: Shape, resources: SVGResources, tapered: boolean) {
	setAttribute(el, 'fill', resources.resolvePaint(tapered ? shape.stroke : shape.fill))
	setAttribute(el, 'fill-opacity', tapered ? shape.strokeOpacity : shape.fillOpacity)
	setAttribute(el, 'fill-rule', shape.fillRule)
	setAttribute(el, 'stroke', tapered ? 'none' : resources.resolvePaint(shape.stroke))
	setAttribute(el, 'stroke-opacity', shape.strokeOpacity)
	setAttribute(el, 'stroke-width', shape.strokeWidth)
	setAttribute(el, 'stroke-linecap', shape.strokeLineCap)
	setAttribute(el, 'stroke-linejoin', shape.strokeLineJoin)
	setAttribute(el, 'stroke-miterlimit', shape.strokeMiterLimit)
	setAttribute(el, 'stroke-dasharray', shape.strokeDashArray.join(' ') || null)
	setAttribute(el, 'stroke-dashoffset', shape.strokeDashOffset || null)
}
