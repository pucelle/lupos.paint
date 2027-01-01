import type {CurvePath, CurvePathGroup} from '../curve-paths/curve-path'


/** Represents the stroke style used to build a variable-width outline. */
export interface ReshapeStrokeStyleData {

	/** The shape of each end of the stroke. Defaults to `butt`. */
	strokeLineCap?: 'butt' | 'round' | 'square'

	/** The shape of each corner. Defaults to `miter`. */
	strokeLineJoin?: 'bevel' | 'round' | 'miter'

	/** The miter limit. Defaults to `10`. */
	strokeMiterLimit?: number

	/** The alternating dash and gap lengths in stroke widths. */
	dashArray?: number[]

	/** The offset into the dash pattern. */
	dashOffset?: number
}


/** Represents the operations applied to a path in drawing order. */
export interface PathReshapeOptions {

	/** The start and end parameters of the portion to keep before smoothing. */
	partial?: [number, number]

	/** The corners to round on the retained portion. */
	smooth?: {

		/** The requested rounding radius. */
		radius: number

		/** The indices of corners to round. Omit to round all eligible corners. */
		cornerIndices?: number[]
	}

	/** The width profile used to turn an open centerline into a filled outline. */
	gradientStroking?: {

		/** The segment range over which the width changes, excluding the end index. */
		indexRange?: [number, number]

		/** The stroke width at the start of the range. */
		startWidth: number

		/** The stroke width at the end of the range. */
		endWidth: number

		/** The exponent applied to the fraction of distance traveled. Defaults to `1`. */
		power?: number
	}
}


/** Represents the centerline and final geometry of a reshaped path. */
export interface ReshapedPaths {

	/** The path after partial extraction and smoothing. */
	continuous: CurvePath

	/** The centerline or its filled outline. Dashed outlines form a group. */
	result: CurvePath | CurvePathGroup
}
