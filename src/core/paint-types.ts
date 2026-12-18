/** Built-in element identity. Custom subclasses inherit their nearest built-in type. */
export enum PaintElementType {

	/** Groups and custom graphics without a built-in representation. */
	None = 0,

	/** Basic shapes. */
	Rect,
	Circle,
	Ellipse,

	/** Authored and generated paths. */
	Path,
	Line,
	Polyline,
	Polygon,
	Arc,
	EllipticalArc,
	QuadraticBezier,
	CubicBezier,

	/** Text and image graphics. */
	Text,
	RichText,
	Image,
}


/** Independent category bits. A path also carries the Shape and Graphic bits. */
export enum PaintElementFlags {
	None = 0,
	Graphic = 1 << 0,
	Shape = 1 << 1,
	Path = 1 << 2,
	TextBlock = 1 << 3,
}


/** Native resource kinds recognized by drawing targets. */
export enum PaintResourceType {
	None = 0,
	LinearGradient,
	RadialGradient,
	ClipPath,
	Mask,
	Pattern,
}


/** Shared resource capabilities, independent of the exact native kind. */
export enum PaintResourceFlags {
	None = 0,
	Gradient = 1 << 0,
	Content = 1 << 1,
}
