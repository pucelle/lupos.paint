import {Box, NumberUtils, ObjectUtils, SizeLike} from 'ff-kit'
import {IntrinsicSizes, LayoutAxis, LayoutConstraints, LayoutOptions, LayoutSpacing, PaintComponent, PaintElement} from '../../core'
import {spacing} from './helpers/spacing'


/** A component whose children determine a preferred size and receive allocations after reflow. */
export abstract class Layout extends PaintComponent {

	/** Frame committed during placement, independent of visual overflow. */
	private frame: Box | null = null

	/** Committed area available to direct children. */
	private content = new Box(0, 0, 0, 0)

	/** Normalized padding in local coordinates. */
	protected paddingOffsets = spacing()

	/** Authored padding shorthand. */
	private _padding: LayoutSpacing = 0

	get padding(): LayoutSpacing {
		return this._padding
	}

	set padding(value: LayoutSpacing) {
		if (!ObjectUtils.deepEqual(this._padding, value)) {
			this._padding = typeof value === 'number' ? value : Object.freeze([...value]) as LayoutSpacing
			this.paddingOffsets = spacing(value)
			this.invalidateLayout()
		}
	}

	/** Preferred outer width, including padding. */
	private _width: number | null = null

	get width(): number | null {
		return this._width
	}

	set width(value: number | null) {
		if (this._width !== value) {
			this._width = value
			this.invalidateLayout()
		}
	}

	/** Preferred outer height, including padding. */
	private _height: number | null = null

	get height(): number | null {
		return this._height
	}

	set height(value: number | null) {
		if (this._height !== value) {
			this._height = value
			this.invalidateLayout()
		}
	}

	/** Minimum outer width. */
	private _minWidth: number = 0

	get minWidth(): number {
		return this._minWidth
	}

	set minWidth(value: number) {
		if (this._minWidth !== value) {
			this._minWidth = value
			this.invalidateLayout()
		}
	}

	/** Maximum outer width. */
	private _maxWidth: number = Infinity

	get maxWidth(): number {
		return this._maxWidth
	}

	set maxWidth(value: number) {
		if (this._maxWidth !== value) {
			this._maxWidth = value
			this.invalidateLayout()
		}
	}

	/** Minimum outer height. */
	private _minHeight: number = 0

	get minHeight(): number {
		return this._minHeight
	}

	set minHeight(value: number) {
		if (this._minHeight !== value) {
			this._minHeight = value
			this.invalidateLayout()
		}
	}

	/** Maximum outer height. */
	private _maxHeight: number = Infinity

	get maxHeight(): number {
		return this._maxHeight
	}

	set maxHeight(value: number) {
		if (this._maxHeight !== value) {
			this._maxHeight = value
			this.invalidateLayout()
		}
	}

	/** Both axes accept allocations. */
	override get layoutAxes() {
		return LayoutAxis.Both
	}

	/** Fixed authored dimensions isolate content changes from outer measurement. */
	override get $layoutBoundary() {
		return this.width !== null && this.height !== null
	}

	/** Resolved local frame. */
	override get layoutBox(): Readonly<Box> | null {
		return this.frame
	}

	/** Inner rectangle after subtracting padding. */
	get contentBox(): Readonly<Box> {
		return this.content
	}

	/** A visual shift is already handled by the child's transform. */
	protected override onChildLayoutOptionsChanged(
		_child: PaintElement,
		previous: Readonly<LayoutOptions> | null,
		current: Readonly<LayoutOptions> | null
	) {
		let {shift: _before, ...before} = previous ?? {}
		let {shift: _after, ...after} = current ?? {}
		if (!ObjectUtils.deepEqual(before, after)) {
			this.invalidateLayout()
		}
	}

	/** Calculate the content limits before applying padding and authored restrictions. */
	protected intrinsicContent(): IntrinsicSizes {
		let box = this.measuredBox!
		let width = Math.max(0, box.width - this.paddingOffsets.horizontal)
		let height = Math.max(0, box.height - this.paddingOffsets.vertical)
		return {minWidth: width, maxWidth: width, minHeight: height, maxHeight: height}
	}

	/** Only authored dimensions can make a size independent of the children. */
	protected override measureIntrinsic(): IntrinsicSizes {
		if (this.$layoutBoundary) {
			return super.measureIntrinsic()
		}

		let sizes = this.intrinsicContent()
		let {horizontal, vertical} = this.paddingOffsets
		let maxWidth = this.limitWidth(this.width ?? sizes.maxWidth + horizontal)
		let maxHeight = this.limitHeight(this.height ?? sizes.maxHeight + vertical)

		return {
			minWidth: Math.min(maxWidth, this.limitWidth(sizes.minWidth + horizontal)),
			maxWidth,
			minHeight: Math.min(maxHeight, this.limitHeight(sizes.minHeight + vertical)),
			maxHeight,
		}
	}

	/** Natural measurement always starts without the last parent's allocation. */
	protected override measure() {
		return this.measureConstrained(new LayoutConstraints())
	}

	/** Resolve width first. A height derived from content cannot reopen width allocation. */
	protected override measureConstrained(limits: LayoutConstraints) {
		let width = limits.hasDefiniteWidth ? limits.minWidth : this.width
		let height = limits.hasDefiniteHeight ? limits.minHeight : this.height
		let {horizontal, vertical} = this.paddingOffsets

		if (width !== null) {
			width = this.limitWidth(limits.constrainWidth(width))
		}

		if (height !== null) {
			height = this.limitHeight(limits.constrainHeight(height))
		}

		let innerWidth = width === null ? null : Math.max(0, width - horizontal)
		let innerHeight = height === null ? null : Math.max(0, height - vertical)
		let size = this.measureContent(innerWidth, innerHeight)

		if (width === null) {
			let preferred = size.width + horizontal
			width = this.limitWidth(limits.constrainWidth(preferred))
			if (width !== preferred) {
				size = this.measureContent(Math.max(0, width - horizontal), innerHeight)
			}
		}

		height ??= this.limitHeight(limits.constrainHeight(size.height + vertical))
		return new Box(0, 0, width, height)
	}

	/** Enforce local width limits, even when the parent's offer is smaller. */
	private limitWidth(value: number) {
		return Math.max(0, NumberUtils.clamp(value, this.minWidth, this.maxWidth))
	}

	/** Enforce local height limits. */
	private limitHeight(value: number) {
		return Math.max(0, NumberUtils.clamp(value, this.minHeight, this.maxHeight))
	}

	/** Report the required inner dimensions. Null keeps an axis automatic. */
	protected abstract measureContent(width: number | null, height: number | null): SizeLike

	/** Commit the selected measurement before placing direct children. */
	protected override arrange() {
		let limits = LayoutConstraints.exact(this.allocatedWidth, this.allocatedHeight)
		let frame = this.frame = this.measureConstrained(limits)
		let padding = this.paddingOffsets
		this.content = new Box(
			padding.left,
			padding.top,
			Math.max(0, frame.width - padding.horizontal),
			Math.max(0, frame.height - padding.vertical)
		)

		this.arrangeContent(this.content)
	}

	/** Apply the chosen allocations and offsets. */
	protected abstract arrangeContent(box: Readonly<Box>): void

	/** @internal Preserve blank space and include any overflow in final bounds. */
	override $updateBounds() {
		let children = this.childBounds(true)
		this.bounds = children && this.frame ? this.frame.union(children) : this.frame
	}

	/** @internal Forget placement owned by the previous parent. */
	override $resetLayout() {
		super.$resetLayout()
		this.frame = null
	}
}
