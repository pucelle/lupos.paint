import {Box, Direction, NumberUtils, type Coord} from 'ff-kit'
import type {ResizeConstraints} from './types'


/**
 * Returns the bounds for a drag relative to its starting geometry.
 * Conflicting constraints leave the original bounds unchanged.
 */
export function resizeBox(
	initial: Box,
	direction: Direction,
	offset: Coord,
	options: ResizeConstraints = {}
): Box {
	let {minSize, maxSize, minBox, maxBox, aspectRatio = 0, centered = false} = options
	let {x, y} = direction.toVector()
	let horizontal = resizeAxis(initial.x, initial.width, x, offset.x, centered)
	let vertical = resizeAxis(initial.y, initial.height, y, offset.y, centered)

	let widths = getAxisLimits(
		horizontal, minSize?.width, maxSize?.width,
		minBox?.left, minBox?.right, maxBox?.left, maxBox?.right
	)

	let heights = getAxisLimits(
		vertical, minSize?.height, maxSize?.height,
		minBox?.top, minBox?.bottom, maxBox?.top, maxBox?.bottom
	)

	let width = horizontal.next
	let height = vertical.next
	let locked = aspectRatio > 0

	if (locked) {
		widths.min = Math.max(widths.min, heights.min * aspectRatio)
		widths.max = Math.min(widths.max, heights.max * aspectRatio)

		// Follow the axis with the larger displacement after accounting for the ratio.
		if (!x || y && Math.abs(height - initial.height) * aspectRatio > Math.abs(width - initial.width)) {
			width = height * aspectRatio
		}
	}

	if (widths.min > widths.max || heights.min > heights.max) {
		return initial.clone()
	}

	width = NumberUtils.clamp(width, widths.min, widths.max)
	height = locked ? width / aspectRatio : NumberUtils.clamp(height, heights.min, heights.max)

	return new Box(
		horizontal.fixed - width * horizontal.anchor,
		vertical.fixed - height * vertical.anchor,
		width,
		height
	)
}


/** Returns the fixed anchor and proposed size along one axis. */
function resizeAxis(
	start: number,
	size: number,
	sign: number,
	delta: number,
	centered: boolean
): {anchor: number; fixed: number; next: number} {
	let anchor = centered || !sign ? 0.5 : sign < 0 ? 1 : 0
	let fixed = start + size * anchor
	let next = size + sign * delta * (centered ? 2 : 1)
	
	return {anchor, fixed, next}
}


/** Converts required and allowed edges into size limits for a fixed anchor. */
function getAxisLimits(
	axis: ReturnType<typeof resizeAxis>,
	min = 0,
	max = Infinity,
	innerStart?: number,
	innerEnd?: number,
	outerStart?: number,
	outerEnd?: number
): {min: number; max: number} {
	let {fixed, anchor} = axis

	if (anchor > 0) {
		min = Math.max(min, (fixed - (innerStart ?? Infinity)) / anchor)
		max = Math.min(max, (fixed - (outerStart ?? -Infinity)) / anchor)
	}

	if (anchor < 1) {
		min = Math.max(min, ((innerEnd ?? -Infinity) - fixed) / (1 - anchor))
		max = Math.min(max, ((outerEnd ?? Infinity) - fixed) / (1 - anchor))
	}

	return {min, max}
}
