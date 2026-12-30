import type {PaintElement} from '../../core'
import type {PaintExportOptions} from '../export-options'
import {bitmapSize, getExportBounds} from '../helpers/export-bounds'
import type {PaintViewport} from '../viewport'
import {CanvasPainter} from './canvas-painter'
import {CanvasSurface} from './helpers/surface'
import {CanvasSurfacePool} from './helpers/surface-pool'


/** Detached output size and encoding settings. */
export interface CanvasExportOptions extends PaintExportOptions {

	/** Physical pixels per output unit. Defaults to one. */
	pixelRatio?: number

	/** Preferred output format, defaulting to PNG. */
	type?: 'image/png' | 'image/jpeg' | 'image/webp'

	/** Encoder quality for lossy formats. */
	quality?: number
}


/** Separate resources and history ensure exports cannot perturb incremental rendering. */
export function exportCanvas(
	document: Document,
	root: PaintElement,
	viewport: PaintViewport,
	options: CanvasExportOptions
): HTMLCanvasElement {
	let {box, view} = getExportBounds(root, viewport, options)
	let ratio = options.pixelRatio ?? 1
	let {width, height} = bitmapSize(box.width, box.height, ratio)

	let surface = new CanvasSurface(document.createElement('canvas'))
	surface.resize(width, height)
	
	let pool = new CanvasSurfacePool(document)
	let painter = new CanvasPainter(pool)

	try {
		let transform = view.translate(-box.x, -box.y).scaleSelf(ratio)
		painter.snapshot(surface, root, transform, options.background)
		return surface.el
	}
	finally {
		painter.clear()
		pool.clear()
	}
}
