import type {BoxLike} from 'ff-kit'
import type {LayoutSpacing, PaintElement} from '../core'


/** Select artwork, then size the independent output in logical units. */
export interface PaintExportOptions {

	/** Include this subtree with its ancestor transforms and effects. */
	root?: PaintElement

	/** Explicit crop in scene coordinates. */
	bounds?: Readonly<BoxLike>

	/** Total output width, including padding. */
	width?: number

	/** Total output height, including padding. */
	height?: number

	/** Natural size multiplier when neither dimension is specified. */
	scale?: number

	/** Extra space in output units, in CSS shorthand order. */
	padding?: LayoutSpacing

	/** Inherit the renderer background unless explicitly set to null. */
	background?: string | null

	/** Apply the view transform and use its bounds as the default crop. */
	useViewport?: boolean
}
