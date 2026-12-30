import {Matrix, SourceUtils} from 'ff-kit'
import {PaintDirty, PaintElement} from '../../core'
import type {PaintExportOptions} from '../export-options'
import {bitmapSize, getExportBounds} from '../helpers/export-bounds'
import type {PaintViewport} from '../viewport'
import {updateElement} from './elements/element'
import {createSVG, setAttribute} from './helpers/attributes'
import {embedFonts} from './helpers/fonts'
import {SVGResources} from './svg-resources'
import {SVGTree} from './svg-tree'


/** Options for a standalone SVG snapshot. */
export interface SVGExportOptions extends PaintExportOptions {

	/** Embed external image sources as data URLs. */
	embedImages?: boolean

	/** Inline referenced web fonts from readable stylesheets. */
	embedFonts?: boolean

	/** Additional @font-face declarations for fonts unavailable through the CSSOM. */
	fontCSS?: string
}


/** A Canvas snapshot always embeds dependent assets. */
export interface SVGCanvasOptions extends Omit<SVGExportOptions, 'embedImages' | 'embedFonts'> {

	/** Physical pixels per output unit. Defaults to one. */
	pixelRatio?: number
}


/** A fresh tree includes culled leaves and gives every definition an independent ID. */
export async function exportSVG(
	host: SVGSVGElement,
	root: PaintElement,
	viewport: PaintViewport,
	options: SVGExportOptions
): Promise<SVGSVGElement> {
	let svg = createSVG(host, 'svg')
	let defs = createSVG(svg, 'defs')
	let layer = createSVG(svg, 'g')
	let {box, view} = getExportBounds(root, viewport, options)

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

	let target = wrapAncestors(root, layer, resources, view)
	new SVGTree(target, resources).sync(root, view)

	await Promise.all([
		options.embedImages && embedImages(svg),
		(options.embedFonts || options.fontCSS) && embedFonts(svg, defs, options.fontCSS),
	])

	return svg
}


/** Reproduce ancestor placement and effects without visiting unrelated sibling branches. */
function wrapAncestors(
	root: PaintElement,
	layer: SVGGElement,
	resources: SVGResources,
	view: Readonly<Matrix>
): SVGGElement {
	let parents: PaintElement[] = []

	for (let parent = root.parent; parent; parent = parent.parent) {
		parents.push(parent)
	}

	for (let parent of parents.reverse()) {
		layer = layer.appendChild(createSVG(layer, 'g'))
		updateElement(layer, parent, PaintDirty.All, resources, view)
	}

	return layer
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


/** Decode at the final bitmap size to preserve sharp glyphs and geometry at high DPI. */
export async function rasterizeSVG(svg: SVGSVGElement, pixelRatio: number): Promise<HTMLCanvasElement> {
	let doc = svg.ownerDocument
	let canvas = doc.createElement('canvas')
	let {width, height} = bitmapSize(
		Number(svg.getAttribute('width')),
		Number(svg.getAttribute('height')),
		pixelRatio
	)

	canvas.width = width
	canvas.height = height
	setAttribute(svg, 'width', width)
	setAttribute(svg, 'height', height)

	let context = canvas.getContext('2d')
	if (!context) {
		throw new Error('Canvas export requires a 2D drawing context.')
	}

	let Serializer = doc.defaultView?.XMLSerializer ?? XMLSerializer
	let xml = new Serializer().serializeToString(svg)
	let url = URL.createObjectURL(new Blob([xml], {type: 'image/svg+xml'}))
	
	try {
		let image = doc.createElement('img')
		image.src = url
		await image.decode()
		context.drawImage(image, 0, 0, width, height)
	}
	finally {
		URL.revokeObjectURL(url)
	}

	return canvas
}
