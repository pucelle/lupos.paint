import type {MatrixLike} from 'ff-kit'
import {PaintDirty} from '../../../core'
import {Line} from '../../../elements/curves/line'
import type {Shape} from '../../../elements'
import {svgPoint} from '../../../geometry/curve/curve-paths/helpers/svg-path-d'
import {getShapeRenderPath} from '../../helpers/shape'
import {setAttribute, type SVGGeometryAttributes} from '../helpers/attributes'
import type {SVGResources} from '../svg-resources'


/** Keep primitive geometry native and serialize all other curves through the geometry API. */
export function updateShape(
	el: SVGElement,
	shape: Shape,
	flags: PaintDirty,
	resources: SVGResources,
	view: MatrixLike,
	cache?: SVGGeometryAttributes
) {
	let tapered = shape.isTapered()
	if (flags & (PaintDirty.Geometry | PaintDirty.RenderGeometry) || tapered && flags & (PaintDirty.Transform | PaintDirty.Style)) {
		if (shape.isRect()) {
			let {rx, ry} = shape.cornerRadii
			setAttribute(el, 'width', Math.max(0, shape.actualWidth))
			setAttribute(el, 'height', Math.max(0, shape.actualHeight))
			setAttribute(el, 'rx', rx || null)
			setAttribute(el, 'ry', ry || null)
		}
		else if (shape.isCircle()) {
			setAttribute(el, 'cx', shape.cx)
			setAttribute(el, 'cy', shape.cy)
			setAttribute(el, 'r', Math.max(0, shape.r))
		}
		else if (Line.canDrawEndpoints(shape)) {
			let d = 'M' + svgPoint(shape.x1, shape.y1) + 'L' + svgPoint(shape.x2, shape.y2)
			setAttribute(el, 'd', d, cache?.d !== undefined && cache.d !== d)
			
			if (cache) {
				cache.d = d
			}
		}
		else {
			if (cache) {
				cache.d = undefined
			}
			
			let path = getShapeRenderPath(shape, view)
			setAttribute(el, 'd', path?.toSVGPathD() ?? '')
		}
	}

	if (flags & PaintDirty.Style) {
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
