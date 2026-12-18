import {Box, BoxLike, Matrix, SourceUtils} from 'ff-kit'
import type {PaintGroup} from '../../core'
import {getPaintedBounds} from '../helpers'
import type {PaintViewport} from '../viewport'
import {createSVG, setAttribute} from './helpers/attributes'
import {SVGResources} from './svg-resources'
import {SVGTree} from './svg-tree'


/** Options for a standalone SVG snapshot. */
export interface SVGExportOptions {

	/** Explicit crop in scene coordinates. */
	bounds?: Readonly<BoxLike>

	/** Extra space on every edge in output units. */
	padding?: number

	/** Optional color behind the artwork. */
	background?: string

	/** Embed external image sources as data URLs. */
	embedImages?: boolean

	/** Apply this renderer's transform and default to its view bounds when available. */
	useViewport?: boolean
}


/** A fresh tree includes culled leaves and gives every definition an independent ID. */
export async function exportSVG(
	host: SVGSVGElement,
	root: PaintGroup,
	viewport: PaintViewport,
	options: SVGExportOptions
) {
	let svg = createSVG(host, 'svg')
	let defs = createSVG(svg, 'defs')
	let layer = createSVG(svg, 'g')
	let view = options.useViewport ? viewport.transform : Matrix.i()
	let box = getExportBounds(root, viewport, view, options)

	setAttribute(svg, 'width', box.width)
	setAttribute(svg, 'height', box.height)
	setAttribute(svg, 'viewBox', [box.x, box.y, box.width, box.height].join(' '))
	svg.appendChild(defs)

	if (options.background) {
		let rect = createSVG(svg, 'rect')
		for (let key of ['x', 'y', 'width', 'height'] as const) {
			setAttribute(rect, key, box[key])
		}
		setAttribute(rect, 'fill', options.background)
		svg.appendChild(rect)
	}

	svg.appendChild(layer)
	setAttribute(layer, 'transform', view.isI() ? null : view.toString())
	
	let resources = new SVGResources(defs)
	resources.setView(view)

	new SVGTree(layer, resources).sync(root, view)

	if (options.embedImages) {
		await embedImages(svg)
	}

	return svg
}


/** Explicit scene bounds take priority over the optional viewport crop. */
function getExportBounds(
	root: PaintGroup,
	viewport: PaintViewport,
	view: Readonly<Matrix>,
	options: SVGExportOptions
) {
	let box: Box
	if (options.bounds) {
		box = view.transformBox(Box.fromLike(options.bounds))
	}
	else if (options.useViewport && viewport.bounds) {
		box = viewport.bounds.clone()
	}
	else {
		let painted = getPaintedBounds(root, view)
		box = painted ? view.transformBox(painted) : new Box(0, 0, 1, 1)
	}

	return options.padding ? box.expand(options.padding) : box
}


/** Resolve a URL once, even if it occurs inside several definition trees. */
async function embedImages(svg: SVGSVGElement) {
	let loaded = new Map<string, Promise<string>>()
	await Promise.all(Array.from(svg.querySelectorAll('image'), async image => {
		let source = image.getAttribute('href')
		if (!source || source.startsWith('data:')) {
			return
		}

		let data = loaded.get(source)
		if (!data) {
			data = SourceUtils.loadAsDataURI(source)
			loaded.set(source, data)
		}

		setAttribute(image, 'href', await data)
	}))
}
