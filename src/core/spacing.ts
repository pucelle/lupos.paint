import {BoxOffsets} from 'ff-kit'
import type {LayoutSpacing} from './layout-options'


/** Share the empty spacing value across children without margins. */
const EMPTY = Object.freeze(new BoxOffsets())


/** Normalize a number or CSS shorthand into immutable edge offsets. */
export function spacing(value: LayoutSpacing = 0): Readonly<BoxOffsets> {
	if (value === 0) {
		return EMPTY
	}

	return typeof value === 'number' ? new BoxOffsets(value) : new BoxOffsets(...value)
}


/** Returns a fixed spacing value or a frozen copy of the supplied margin or padding array. */
export function snapshotSpacing(value: LayoutSpacing): LayoutSpacing {
	return typeof value === 'number' ? value : Object.freeze([...value]) as LayoutSpacing
}
