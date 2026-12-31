import type {Box, SizeLike} from 'ff-kit'
import type {IntrinsicSizes, LayoutAlignment} from '../../core'
import {allocateFlex, FlexAllocationItem} from './helpers/flex-allocator'
import {distributeSpace, FlexAxis} from './helpers/flex-axis'
import type {LayoutChild} from './helpers/layout-size'
import {Layout} from './layout'
import type {FlexDirection, FlexJustifyContent} from './types'


/** One direct child's main-axis allocation and dependent cross size. */
interface FlexSlot extends FlexAllocationItem {

	/** Geometry in the parent's space. */
	item: LayoutChild

	/** Resolved item alignment. */
	align: LayoutAlignment

	/** The cross-axis size used to measure and align this child. */
	cross: number

	/** The measured or assigned height. `null` allows automatic sizing. */
	height: number | null
}


/** Most recent query, reused while placing a container under the same constraints. */
interface FlexMeasurement {

	/** Width known before measuring. */
	width: number | null

	/** Height known before measuring. */
	height: number | null

	/** Items in structural element order. */
	slots: FlexSlot[]

	/** Occupied main-axis size including gaps and margins. */
	main: number

	/** Largest outer cross-axis size. */
	cross: number
}


/** Single-line flexible layout with width-dependent text reflow. */
export class Flex extends Layout {

	/** Authored translations are applied after alignment and allocation. */
	protected override get measuresTranslations(): boolean {
		return false
	}

	/** Calculated slots belong to this container alone. */
	private calculation: FlexMeasurement | null = null

	/** Physical axes corresponding to the current direction. */
	private axis = new FlexAxis('row')

	/** Main axis and placement order. */
	private _direction: FlexDirection = 'row'

	get direction(): FlexDirection {
		return this._direction
	}

	set direction(value: FlexDirection) {
		if (this._direction !== value) {
			let previous = this.axis
			this._direction = value
			this.axis = new FlexAxis(value)

			if (previous.horizontal === this.axis.horizontal) {
				this.invalidateArrangement()
			}
			else {
				this.invalidateLayout()
			}
		}
	}

	/** Space between adjacent elements. */
	private _gap: number = 0

	get gap(): number {
		return this._gap
	}

	set gap(value: number) {
		if (this._gap !== value) {
			this._gap = value
			this.invalidateLayout()
		}
	}

	/** Default cross-axis alignment. */
	private _alignItems: LayoutAlignment = 'start'

	get alignItems(): LayoutAlignment {
		return this._alignItems
	}

	set alignItems(value: LayoutAlignment) {
		if (this._alignItems !== value) {
			this._alignItems = value
			this.invalidateLayout()
		}
	}

	/** Distribution after flexible space has been allocated. */
	private _justifyContent: FlexJustifyContent = 'start'

	get justifyContent(): FlexJustifyContent {
		return this._justifyContent
	}

	set justifyContent(value: FlexJustifyContent) {
		if (this._justifyContent !== value) {
			this._justifyContent = value
			this.invalidateArrangement()
		}
	}

	/**
	 * Clears the flex calculation and returns whether invalidation should continue.
	 * @internal
	 */
	override $invalidateMeasurement(alreadyQueued = false, placed = false): boolean {
		this.calculation = null
		return super.$invalidateMeasurement(alreadyQueued, placed)
	}

	/** Aggregate minimum dimensions, including gaps only between real elements. */
	protected override intrinsicContent(): IntrinsicSizes {
		let row = this.axis.horizontal
		let gap = Math.max(0, this.layoutChildren.length - 1) * this.gap
		let minWidth = row ? gap : 0
		let minHeight = row ? 0 : gap
		let maxHeight = minHeight

		for (let child of this.layoutChildren) {
			let item = this.layoutChild(child)
			let width = item.minWidth + item.margin.horizontal
			let height = item.minHeight + item.margin.vertical
			let upper = (item.options.maxHeight ?? child.intrinsicSizes.maxHeight) + item.margin.vertical

			minWidth = row ? minWidth + width : Math.max(minWidth, width)
			minHeight = row ? Math.max(minHeight, height) : minHeight + height
			maxHeight = row ? Math.max(maxHeight, upper) : maxHeight + upper
		}

		let maxWidth = Math.max(0, this.measuredBox!.width - this.paddingOffsets.horizontal)
		return {minWidth, maxWidth, minHeight, maxHeight}
	}

	/** Resolve each distinct constraint pair once before placing children. */
	protected override measureContent(width: number | null, height: number | null): SizeLike {
		let result = this.calculation
		if (!result || result.width !== width || result.height !== height) {
			result = this.calculation = this.calculate(width, height)
		}

		return this.axis.horizontal
			? {width: result.main, height: result.cross}
			: {width: result.cross, height: result.main}
	}

	/** Columns resolve widths before computing bases. Rows finalize widths before measuring heights. */
	private calculate(width: number | null, height: number | null): FlexMeasurement {
		let row = this.axis.horizontal
		let items = this.layoutChildren.map(child => this.layoutChild(child))
		let available = row ? width : height
		let across = row ? height : width

		if (!row && across === null) {
			across = items.reduce((max, item) => {
				return Math.max(max, item.width(item.natural.width) + item.margin.horizontal)
			}, 0)
		}

		let slots = items.map(item => this.makeSlot(item, across))
		let spacing = Math.max(0, slots.length - 1) * this.gap

		for (let item of items) {
			spacing += this.axis.mainMargin(item.margin)
		}

		allocateFlex(available === null ? null : available - spacing, slots)

		let main = spacing
		let cross = 0
		
		for (let slot of slots) {
			let item = slot.item

			if (row && slot.height === null) {
				let height = item.measure(slot.main, null).height
				slot.cross = item.height(height)
				if (slot.cross !== height) {
					slot.height = slot.cross
				}
			}
			else if (!row) {
				let automatic = slot.main === slot.height && item.options.basis === undefined
				slot.height = automatic ? null : slot.main
			}

			main += slot.main
			cross = Math.max(cross, slot.cross + this.axis.crossMargin(item.margin))
		}

		return {width, height, slots, main, cross}
	}

	/** Only an independently known row height may determine an image's initial width. */
	private makeSlot(item: LayoutChild, across: number | null): FlexSlot {
		let row = this.axis.horizontal
		let {basis, grow = 0, shrink = 1, alignSelf, maxWidth, maxHeight} = item.options
		let align = alignSelf ?? this.alignItems
		let space = across === null ? null : Math.max(0, across - this.axis.crossMargin(item.margin))
		let cross = 0
		let height: number | null = null

		if (row) {
			if (align === 'stretch' && space !== null) {
				cross = item.height(space)
				height = cross
			}

			basis ??= item.measure(null, height).width
		}
		else {
			let preferred = item.natural.width
			let limit = space ?? preferred
			
			cross = item.width(align === 'stretch' ? limit : Math.min(limit, preferred))
			height = item.measure(cross, null).height
			basis ??= height
		}

		return {
			item, align, cross, height, grow, shrink,
			basis: Math.max(0, basis),
			min: row ? item.minWidth : item.minHeight,
			max: (row ? maxWidth : maxHeight) ?? Infinity,
			main: 0,
		}
	}

	/** Place the resolved slots. Stretching never feeds back into the finalized widths. */
	protected override arrangeContent(box: Readonly<Box>) {
		let row = this.axis.horizontal
		let result = this.calculation!

		// A min/max height may have constrained an automatic column after reflow.
		// Redistribute vertical slots with exactly the same horizontal constraints.
		if (!row && result.height === null && result.main !== box.height) {
			result = this.calculate(result.width, box.height)
		}

		let {main, slots} = result
		let remaining = (row ? box.width : box.height) - main
		let {start, extra} = distributeSpace(this.justifyContent, remaining, slots.length)

		for (let slot of slots) {
			let {item, align} = slot
			let space = (row ? box.height : box.width) - this.axis.crossMargin(item.margin)
			let free = space - slot.cross
			let offset = align === 'end' ? free : align === 'center' ? free / 2 : 0
			let {x, y} = this.axis.position(box, item.margin, start, offset, slot.main)
			let width = row ? slot.main : slot.cross
			let height = row && align === 'stretch' && result.height === null ? item.height(space) : slot.height

			item.place(x, y, width, height)
			start += slot.main + this.axis.mainMargin(item.margin) + this.gap + extra
		}
	}
}
