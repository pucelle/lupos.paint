import type {MatrixLike} from 'ff-kit'
import {PaintDirty, PaintElement} from '../../../core'
import {Circle, Image, Rect, Shape, TextBlock} from '../../../elements'
import {createSVG, setAttribute} from '../helpers/attributes'
import type {SVGResources} from '../svg-resources'
import {updateImage} from './image'
import {updateShape} from './shape'
import {updateText} from './text'


/** One stable native root per paint element, including all layout components. */
export function createElement(parent: SVGElement, node: PaintElement) {
	if (node.isGroup() || node instanceof Image) {
		return createSVG(parent, 'g')
	}
	else if (node instanceof Rect) {
		return createSVG(parent, 'rect')
	}
	else if (node instanceof Circle) {
		return createSVG(parent, 'circle')
	}
	else if (node instanceof Shape) {
		return createSVG(parent, 'path')
	}
	else if (node instanceof TextBlock) {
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
	view: MatrixLike
) {
	if (flags & PaintDirty.Transform) {
		let transform = node.$placedTransform()
		setAttribute(el, 'transform', transform.isI() ? null : transform.toString())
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
		setAttribute(el, 'cursor', node.cursor === 'auto' ? null : node.cursor)
		setAttribute(el, 'pointer-events', node.disabled ? 'none' : null)
	}

	if (node instanceof Shape) {
		updateShape(el, node, flags, resources, view)
	}
	else if (flags & (PaintDirty.Geometry | PaintDirty.Layout | PaintDirty.Style)) {
		if (node instanceof TextBlock) {
			updateText(el, node)
		}
		else if (node instanceof Image) {
			updateImage(el, node)
		}
	}
}
