/** Work requested by a node. Multiple changes accumulate until presentation succeeds. */
export enum PaintDirty {

	/** No pending changes. */
	None = 0,

	/** Child membership, parent or drawing order changed. */
	Structure = 1 << 0,

	/** The primitive's shape or intrinsic size changed. */
	Geometry = 1 << 1,

	/** Drawing properties changed without affecting measurement. */
	Style = 1 << 2,

	/** The local placement or an ancestor's transform changed. */
	Transform = 1 << 3,

	/** Local or inherited opacity changed. */
	Opacity = 1 << 4,

	/** Natural bounds, final bounds or child placement may have changed. */
	Layout = 1 << 5,

	/** Local visibility or an ancestor's visibility changed. */
	Visibility = 1 << 6,

	/** The rendered path changed without affecting intrinsic measurement. */
	RenderGeometry = 1 << 7,

	/** Hit eligibility and cursor changes without painting. */
	Interaction = 1 << 8,

	/** A newly mounted node or a renderer's first view of the scene. */
	All = Structure | Geometry | Style | Transform | Opacity | Layout | Visibility | RenderGeometry | Interaction,
}


/** 
 * Only these changes are inherited by an entire subtree.
 * Which's parent change affect all the children,
 * Such that it needs re-paint.
 */
export const INHERITED = PaintDirty.Transform | PaintDirty.Opacity | PaintDirty.Visibility

/** 
 * Inputs that can affect natural bounds and placement.
 * Such that it needs re-layout.
 */
export const MEASUREMENT_INPUTS = PaintDirty.Structure | PaintDirty.Geometry | PaintDirty.Layout
