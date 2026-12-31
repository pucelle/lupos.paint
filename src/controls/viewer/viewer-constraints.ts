import {Box, type Matrix} from 'ff-kit'
import {spacing} from '../../core/spacing'
import type {LayoutSpacing} from '../../core'


/** Ignore impossible padding on hidden or very small hosts. */
export function innerBox(box: Box, padding?: LayoutSpacing): Box {
	let edges = spacing(padding)

	return box.width > edges.horizontal && box.height > edges.vertical
		? new Box(
			box.x + edges.left,
			box.y + edges.top,
			box.width - edges.horizontal,
			box.height - edges.vertical
		)
		: box.clone()
}


/** Move each axis independently, including rectangles spanning both edges. */
export function reveal(matrix: Matrix, box: Box, area: Box): Matrix {
	let b = matrix.transformBox(box)

	return matrix.translateSelf(
		correction(b.left, b.right, area.left, area.right),
		correction(b.top, b.bottom, area.top, area.bottom)
	)
}


/** Minimal correction on one axis, aligning the nearest edge for oversized boxes. */
function correction(start: number, end: number, min: number, max: number): number {
	let left = min - start
	let right = max - end

	if (end - start > max - min) {
		return Math.abs(left) <= Math.abs(right) ? left : right
	}
	
	return Math.max(0, left) + Math.min(0, right)
}
