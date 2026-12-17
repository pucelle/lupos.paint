import {Box, BoxOffsets, NumberUtils} from 'ff-kit'
import {LayoutAxis, LayoutConstraints, LayoutOptions, PaintElement} from '../../../core'
import {spacing} from './spacing'


/** Translate between a child's local sizing API and its footprint in parent coordinates. */
export class LayoutChild {

	/** Direct child being measured. */
	readonly child: PaintElement

	/** Parent-facing instructions. */
	readonly options: Readonly<LayoutOptions>

	/** Outer spacing, always in parent units. */
	readonly margin: Readonly<BoxOffsets>

	/** Axis-aligned scaling used to convert offered sizes to child units. */
	private sx: number
	private sy: number

	/** Resizable axes. Skew and rotation use a fixed bounding rectangle. */
	readonly axes: LayoutAxis

	/** Preferred footprint, independent of the previous placement. */
	readonly natural: Box

	constructor(child: PaintElement) {
		this.child = child
		this.options = child.layout ?? {}
		this.margin = spacing(this.options.margin)

		let {a, b, c, d} = child.transform
		this.sx = Math.abs(a)
		this.sy = Math.abs(d)
		this.axes = b || c || !a || !d ? LayoutAxis.None : child.layoutAxes
		this.natural = this.footprint(child.measuredBox)
	}

	/** Leave authored translation as an independent displacement after alignment. */
	private footprint(box: Readonly<Box> | null) {
		if (!box) {
			return new Box(0, 0, 0, 0)
		}

		let matrix = this.child.transform
		return matrix.transformBox(box).translateSelf(-matrix.e, -matrix.f)
	}

	/** Horizontal minimum, with an explicit zero permitting overflow. */
	get minWidth() {
		let min = this.axes & LayoutAxis.Width ? this.child.intrinsicSizes.minWidth * this.sx : this.natural.width
		return Math.max(0, this.options.minWidth ?? min)
	}

	/** Vertical minimum, before imposing an optional clipping allocation. */
	get minHeight() {
		let min = this.axes & LayoutAxis.Height ? this.child.intrinsicSizes.minHeight * this.sy : this.natural.height
		return Math.max(0, this.options.minHeight ?? min)
	}

	/** Resolve a preferred horizontal slot within item limits. */
	width(value: number) {
		return NumberUtils.clamp(value, this.minWidth, this.options.maxWidth ?? Infinity)
	}

	/** Resolve a preferred vertical slot within item limits. */
	height(value: number) {
		return NumberUtils.clamp(value, this.minHeight, this.options.maxHeight ?? Infinity)
	}

	/** Convert a parent allocation to exact limits on supported axes. */
	private limits(width: number | null, height: number | null) {
		return LayoutConstraints.exact(
			width !== null && this.axes & LayoutAxis.Width ? width / this.sx : null,
			height !== null && this.axes & LayoutAxis.Height ? height / this.sy : null
		)
	}

	/** Query dependent dimensions without changing the live node. */
	measure(width: number | null, height: number | null) {
		if (!this.axes || width === null && height === null) {
			return this.natural
		}

		return this.footprint(this.child.measureFor(this.limits(width, height)))
	}

	/** Align the footprint origin, leaving the child's authored matrix intact. */
	place(x: number, y: number, width: number | null, height: number | null) {
		let limits = this.limits(width, height)
		let box = this.measure(width, height)
		this.child.$setLayoutSize(
			limits.hasDefiniteWidth ? limits.minWidth : null,
			limits.hasDefiniteHeight ? limits.minHeight : null
		)
		this.child.$setLayoutOffset(x - box.x, y - box.y)
	}
}
