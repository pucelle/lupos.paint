import type {MatrixLike} from 'ff-kit'
import {PaintDirty, PaintElement, PaintElementFlags, PaintElementType} from '../../../core'
import {getDetailBlock} from '../../helpers/details'
import {createSVG, setAttribute, type SVGGeometryAttributes} from '../helpers/attributes'
import type {SVGResources} from '../svg-resources'
import {updateImage} from './image'
import {updateShape} from './shape'
import {updateText} from './text'


/** One stable native root per paint element, including all layout components. */
export function createElement(parent: SVGElement, node: PaintElement, simplified: boolean): SVGGElement {
	let type = node.elementType
	let flags = node.elementFlags

	if (simplified && (type === PaintElementType.Image || flags & PaintElementFlags.TextBlock)) {
		return createSVG(parent, 'rect')
	}

	if (node.isGroup() || type === PaintElementType.Image || type === PaintElementType.RichText) {
		return createSVG(parent, 'g')
	}
	else if (type === PaintElementType.Rect) {
		return createSVG(parent, 'rect')
	}
	else if (type === PaintElementType.Circle) {
		return createSVG(parent, 'circle')
	}
	else if (flags & PaintElementFlags.Shape) {
		return createSVG(parent, 'path')
	}
	else if (flags & PaintElementFlags.TextBlock) {
		return createSVG(parent, 'text')
	}

	throw new TypeError(`Unsupported SVG graphic: ${node.constructor.name}`)
}


/** Native groups already propagate local transforms, opacity and visibility. */
export function updateElement(
	el: SVGElement,
	node: PaintElement,
	flags: PaintDirty,
	resources: SVGResources,
	view: MatrixLike,
	simplified = false,
	cache?: SVGGeometryAttributes
) {
	if (flags & PaintDirty.Transform) {
		let transform = node.$boundsTransform()
		let changed = cache?.transform && !cache.transform.equals(transform)
		
		setAttribute(el, 'transform', transform.isI() ? null : transform.toString(), changed)
		
		if (cache) {
			cache.transform = transform
		}
	}
	if (flags & PaintDirty.Opacity) {
		setAttribute(el, 'opacity', node.$effectiveOpacity === 1 ? null : node.$effectiveOpacity)
	}
	if (flags & PaintDirty.Visibility) {
		setAttribute(el, 'display', node.visible ? null : 'none')
	}
	if (flags & PaintDirty.Style) {
		resources.update(el, node)
		setAttribute(el, 'clip-path', resources.reference(node.clipPath))
		setAttribute(el, 'mask', resources.reference(node.mask))
	}
	if (flags & PaintDirty.Interaction) {
		setAttribute(el, 'cursor', node.cursor === 'auto' ? null : node.cursor)
	}

	if (node.isShape()) {
		updateShape(el, node, flags, resources, view, cache)
	}
	else if (flags & (PaintDirty.Geometry | PaintDirty.Layout | PaintDirty.Style)) {
		if (simplified && (node.isTextBlock() || node.isImage())) {
			let {box, fill} = getDetailBlock(node)

			for (let key of ['x', 'y', 'width', 'height'] as const) {
				setAttribute(el, key, box?.[key] ?? 0)
			}
			
			setAttribute(el, 'fill', fill)
		}
		else if (node.isTextBlock()) {
			updateText(el, node)
		}
		else if (node.isImage()) {
			updateImage(el, node)
		}
	}
}
