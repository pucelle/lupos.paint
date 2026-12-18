import {Window} from 'happy-dom'
import {PaintViewRendererOptions, SVGRenderer} from 'lupos.paint'


/** Exercise a supplied SVG from a separate document without installing global browser objects. */
export function createTarget(options?: PaintViewRendererOptions) {
	let document = new Window().document
	let host = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
	return new SVGRenderer(host as unknown as SVGSVGElement, options)
}
