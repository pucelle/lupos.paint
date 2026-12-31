import {Box, BoxOffsets, NumberUtils} from 'ff-kit'
import {LayoutAxis, LayoutConstraints, LayoutOptions, PaintElement} from '../../../core'
import {spacing} from '../../../core/spacing'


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
	private footprint(box: Readonly<Box> | null): Box {
		if (!box) {
			return new Box(0, 0, 0, 0)
		}

		let matrix = this.child.transform
		return matrix.transformBox(box).translateSelf(-matrix.e, -matrix.f)
	}

	/** Horizontal minimum, with an explicit zero permitting overflow. */
	get minWidth(): number {
		if (this.options.fill) {
			return Math.max(0, this.options.minWidth ?? 0)
		}

		let min = this.axes & LayoutAxis.Width ? this.child.intrinsicSizes.minWidth * this.sx : this.natural.width
		return Math.max(0, this.options.minWidth ?? min)
	}

	/** Vertical minimum, before imposing an optional clipping allocation. */
	get minHeight(): number {
		if (this.options.fill) {
			return Math.max(0, this.options.minHeight ?? 0)
		}

		let min = this.axes & LayoutAxis.Height ? this.child.intrinsicSizes.minHeight * this.sy : this.natural.height
		return Math.max(0, this.options.minHeight ?? min)
	}

	/** Resolve a preferred horizontal slot within item limits. */
	width(value: number): number {
		return NumberUtils.clamp(value, this.minWidth, this.options.maxWidth ?? Infinity)
	}

	/** Resolve a preferred vertical slot within item limits. */
	height(value: number): number {
		return NumberUtils.clamp(value, this.minHeight, this.options.maxHeight ?? Infinity)
	}

	/** Returns exact limits, or `null` when the child uses its natural footprint. */
	private limits(width: number | null, height: number | null): LayoutConstraints | null {
		if (!this.axes || width === null && height === null) {
			return null
		}

		return LayoutConstraints.exact(
			width !== null && this.axes & LayoutAxis.Width ? width / this.sx : null,
			height !== null && this.axes & LayoutAxis.Height ? height / this.sy : null
		)
	}

	/** Query dependent dimensions without changing the live node. */
	measure(width: number | null, height: number | null): Box {
		return this.measureFor(this.limits(width, height))
	}

	/** Returns the footprint for the supplied child-local limits. */
	private measureFor(limits: LayoutConstraints | null): Box {
		return limits ? this.footprint(this.child.measureFor(limits)) : this.natural
	}

	/** Aligns the child using the footprint measured for this allocation, when available. */
	place(x: number, y: number, width: number | null, height: number | null, footprint?: Readonly<Box>) {
		let limits = this.limits(width, height)
		let box = footprint ?? this.measureFor(limits)
		
		this.child.$setLayoutSize(
			limits?.hasDefiniteWidth ? limits.minWidth : null,
			limits?.hasDefiniteHeight ? limits.minHeight : null
		)
		this.child.$setLayoutOffset(x - box.x, y - box.y)
	}
}
