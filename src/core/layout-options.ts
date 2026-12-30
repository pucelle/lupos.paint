import {Coord, Direction} from 'ff-kit'
import {snapshotSpacing} from './spacing'


/** Edge spacing in top, right, bottom, left shorthand order. */
export type LayoutSpacing = number
	| readonly [number]
	| readonly [number, number]
	| readonly [number, number, number]
	| readonly [number, number, number, number]

/** Cross-axis alignment within a layout. */
export type LayoutAlignment = 'start' | 'center' | 'end' | 'stretch'


/** Offsets from a stack's inner edges. */
export interface StackPosition {

	/** Left inset. */
	left?: number

	/** Right inset. */
	right?: number

	/** Top inset. */
	top?: number

	/** Bottom inset. */
	bottom?: number
}


/** A child's instructions to its immediate layout parent. */
export interface LayoutOptions {

	/**
	 * Cover the full layout frame including padding, inset by margin.
	 * Excludes this item from measurement and takes precedence over position and anchor.
	 * Yoy may treat it as CSS `inset(0)`.
	 */
	fill?: boolean

	/** Space outside the item. */
	margin?: LayoutSpacing

	/** Override the natural minimum width. */
	minWidth?: number

	/** Limit the horizontal allocation. */
	maxWidth?: number

	/** Override the natural minimum height. */
	minHeight?: number

	/** Limit the vertical allocation. */
	maxHeight?: number

	/** Share of positive free space. */
	grow?: number

	/** Shrink weight relative to the basis. */
	shrink?: number

	/** Preferred main-axis allocation before distributing free space. */
	basis?: number

	/** Override the parent's cross-axis alignment. */
	alignSelf?: LayoutAlignment

	/** Parent-space translation applied after placement, without reserving space. */
	shift?: Readonly<Coord>

	/** Inset from stack edges and exclude this child from the shared anchor bounds. */
	position?: Readonly<StackPosition>

	/** Override Stack.align with a local coordinate or a direction on the footprint. */
	anchor?: Direction | Readonly<Coord>
}


/** Snapshot mutable inputs while retaining the shared direction objects. */
export function snapshotLayoutOptions(value: LayoutOptions | null): Readonly<LayoutOptions> | null {
	if (!value) {
		return null
	}

	let options = {...value}
	if (options.margin !== undefined) {
		options.margin = snapshotSpacing(options.margin)
	}

	if (options.shift) {
		let {x, y} = options.shift
		options.shift = Object.freeze({x, y})
	}

	if (options.position) {
		options.position = Object.freeze({...options.position})
	}

	if (options.anchor && !(options.anchor instanceof Direction)) {
		let {x, y} = options.anchor
		options.anchor = Object.freeze({x, y})
	}

	return Object.freeze(options)
}
