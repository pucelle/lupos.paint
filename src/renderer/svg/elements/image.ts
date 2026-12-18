import type {Image} from '../../../elements'
import {createSVG, setAttribute} from '../helpers/attributes'


/** Retain both layers while the image element owns decoding, replacement and failure. */
export function updateImage(el: SVGElement, image: Image) {
	let placeholder = el.children[0] ?? el.appendChild(createSVG(el, 'rect'))
	let bitmap = el.children[1] ?? el.appendChild(createSVG(el, 'image'))
	let destination = image.placement?.destination
	for (let layer of [placeholder, bitmap]) {
		let box = layer === bitmap && destination ? destination : image.localBox
		setAttribute(layer, 'x', box?.x ?? 0)
		setAttribute(layer, 'y', box?.y ?? 0)
		setAttribute(layer, 'width', box?.width ?? 0)
		setAttribute(layer, 'height', box?.height ?? 0)
	}

	let source = image.source
	setAttribute(placeholder, 'fill', image.placeholder ?? 'none')
	setAttribute(placeholder, 'display', source ? 'none' : null)
	setAttribute(bitmap, 'href', source ? source.currentSrc || source.src || image.src : null)
	setAttribute(bitmap, 'display', source ? null : 'none')
	
	let aspect = image.fit === 'fill' ? 'none' : image.fit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet'
	setAttribute(bitmap, 'preserveAspectRatio', aspect)
}
