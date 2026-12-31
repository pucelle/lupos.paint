import type {Box, BoxOffsets, Coord} from 'ff-kit'
import type {FlexDirection, FlexJustifyContent} from '../types'


/** Map logical main and cross coordinates to physical placement without reordering nodes. */
export class FlexAxis {

	/** Rows distribute widths, columns distribute heights. */
	readonly horizontal: boolean

	/** Reverse placement starts at the far edge. */
	readonly reversed: boolean

	constructor(direction: FlexDirection) {
		this.horizontal = direction === 'row' || direction === 'row-reverse'
		this.reversed = direction.endsWith('-reverse')
	}

	/** Main axis outer spacing. */
	mainMargin(margin: Readonly<BoxOffsets>): number {
		return this.horizontal ? margin.horizontal : margin.vertical
	}

	/** Cross axis outer spacing. */
	crossMargin(margin: Readonly<BoxOffsets>): number {
		return this.horizontal ? margin.vertical : margin.horizontal
	}

	/** Convert the start of the outer margin box into a physical content position. */
	position(box: Readonly<Box>, margin: Readonly<BoxOffsets>, start: number, cross: number, size: number): Coord {
		let length = this.horizontal ? box.width : box.height
		let main = this.reversed ? length - start - size - this.mainMargin(margin) : start
		return {
			x: box.x + margin.left + (this.horizontal ? main : cross),
			y: box.y + margin.top + (this.horizontal ? cross : main),
		}
	}
}


/** Leading space and extra separation, excluding the authored gap. */
export function distributeSpace(
	mode: FlexJustifyContent,
	remaining: number,
	count: number
): {start: number; extra: number} {
	let start = 0
	let extra = 0
	if (mode === 'end') {
		start = remaining
	}
	else if (mode === 'center') {
		start = remaining / 2
	}
	else if (remaining > 0 && count) {
		if (mode === 'space-between' && count > 1) {
			extra = remaining / (count - 1)
		}
		else if (mode === 'space-around') {
			extra = remaining / count
			start = extra / 2
		}
		else if (mode === 'space-evenly') {
			start = extra = remaining / (count + 1)
		}
	}

	return {start, extra}
}
