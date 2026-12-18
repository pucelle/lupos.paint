/** Changes local to a single visual target, independent of PaintDirty. */
export enum ViewDirty {

	/** Scene changes alone require presentation. */
	None = 0,

	/** Logical dimensions changed. */
	Size = 1 << 0,

	/** Scene-to-view mapping changed. */
	Transform = 1 << 1,

	/** Visible limits or culling changed. */
	Bounds = 1 << 2,

	/** The backdrop changed. */
	Background = 1 << 3,

	/** Rebuild the native representation. */
	Redraw = 1 << 4,

	/** First draw or recovery. */
	All = Size | Transform | Bounds | Background | Redraw,
}
