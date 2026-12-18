import {Box, Matrix} from 'ff-kit'
import {spacing} from '../../components/layouts/helpers/spacing'
import type {LayoutSpacing, PaintElement} from '../../core'
import type {PaintExportOptions} from '../export-options'
import type {PaintViewport} from '../viewport'
import {getPaintedBounds} from './bounding-box'


/** Fit into a padded destination without distortion. Empty targets can occur while hidden. */
export function fitContentBounds(source: Box, target: Readonly<Box>, padding?: LayoutSpacing) {
	let edges = spacing(padding)
	let inner = new Box(
		target.x + edges.left,
		target.y + edges.top,
		target.width - edges.horizontal,
		target.height - edges.vertical
	)

	return inner.width > 0 && inner.height > 0 && source.width > 0 && source.height > 0
		? Matrix.fromBoxPair(source, inner, 'contain')
		: Matrix.i()
}


/** Keep native coordinates for natural-size exports. Sized outputs use an origin of zero. */
export function getExportBounds(root: PaintElement, viewport: PaintViewport, options: PaintExportOptions) {
	let view = options.useViewport ? viewport.transform : Matrix.i()
	let source: Box

	if (options.bounds) {
		source = view.transformBox(Box.fromLike(options.bounds))
	}
	else if (options.useViewport && viewport.bounds) {
		source = viewport.bounds.clone()
	}
	else {
		let painted = getPaintedBounds(root, view)
		source = painted ? view.transformBox(painted) : new Box(0, 0, 1, 1)
	}

	let {width, height, scale = 1, padding} = options
	let edges = spacing(padding)

	if (width === undefined && height === undefined && scale === 1) {
		let box = source.expand(edges.top, edges.right, edges.bottom, edges.left)
		return {box, view}
	}

	let w = source.width || 1
	let h = source.height || 1

	if (width !== undefined) {
		height ??= (width - edges.horizontal) * h / w + edges.vertical
	}
	else if (height !== undefined) {
		width = (height - edges.vertical) * w / h + edges.horizontal
	}
	else {
		width = w * scale + edges.horizontal
		height = h * scale + edges.vertical
	}

	if (!Number.isFinite(width) || !Number.isFinite(height)
		|| width <= edges.horizontal || height <= edges.vertical
	) {
		throw new RangeError('Export dimensions must leave space for the artwork.')
	}

	let box = new Box(0, 0, width, height)
	let fit = fitContentBounds(source, box, padding)

	return {box, view: view.preMultiply(fit)}
}


/** Both SVG rasterization and native Canvas snapshots use the same output rounding. */
export function bitmapSize(width: number, height: number, pixelRatio = 1) {
	width = Math.ceil(width * pixelRatio)
	height = Math.ceil(height * pixelRatio)
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || pixelRatio <= 0) {
		throw new RangeError('Canvas export requires positive dimensions and pixel ratio.')
	}

	return {width, height}
}
