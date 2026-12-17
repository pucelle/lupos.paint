import {Box, Direction, Point} from 'ff-kit'
import {LayoutChild} from './helpers/layout-size'
import {Layout} from './layout'


/** Overlap children around a shared anchor or position them against the inner edges. */
export class Stack extends Layout {

	/** Default child anchor and alignment of the combined bounds within the stack. */
	private _align = Direction.TopLeft

	get align(): Direction {
		return this._align
	}

	set align(value: Direction) {
		if (this._align !== value) {
			this._align = value
			this.invalidateLayout()
		}
	}

	/** Shared point in stack coordinates, published when placement is committed. */
	private anchor = Object.freeze(new Point())

	/** Where the alignment located in current origin. */
	get alignedAnchor(): Readonly<Point> {
		return this.anchor
	}

	/** The unpositioned children determine the same union for every parent allocation. */
	private union: Box | null = null

	/** @internal Child geometry, alignment and layout options can change the union. */
	override $invalidateMeasurement() {
		this.union = null
		super.$invalidateMeasurement()
	}

	/** Different anchors can make the minimum span larger than any single child. */
	protected override intrinsicContent() {
		let minimum = this.anchorBounds(true)
		let preferred = this.measureContent()

		return {
			minWidth: minimum.width,
			maxWidth: preferred.width,
			minHeight: minimum.height,
			maxHeight: preferred.height,
		}
	}

	/** Measure without changing the anchor used for the current frame. */
	protected override measureContent() {
		return this.union ??= this.anchorBounds(false)
	}

	/** Normalize each footprint around its own anchor before combining margins. */
	private anchorBounds(minimum: boolean) {
		let union = Box.empty()

		for (let child of this.children) {
			if (child.layout?.position) {
				continue
			}

			let item = new LayoutChild(child)

			let size = minimum
				? new Box(item.natural.x, item.natural.y, item.minWidth, item.minHeight)
				: this.allocate(item, null, null).size

			let anchor = this.childAnchor(item, size)
			let bounds = size.translate(-anchor.x, -anchor.y)
			union.unionSelf(bounds.expandByBoxOffsetsSelf(item.margin))
		}

		return union
	}

	/** Directions refer to the footprint. Explicit coordinates originate in child space. */
	private childAnchor(item: LayoutChild, size: Box) {
		let anchor = item.options.anchor ?? this.align
		if (anchor instanceof Direction) {
			return size.anchorPointAt(anchor)
		}

		let matrix = item.child.transform
		return matrix.transformPoint(anchor).translateSelf(-matrix.e, -matrix.f)
	}

	/** One exact dimension can establish the other through aspect ratio or wrapping. */
	private allocate(item: LayoutChild, availableWidth: number | null, availableHeight: number | null) {
		let {left, right, top, bottom} = item.options.position ?? {}
		let width: number | null = null
		let height: number | null = null

		if (availableWidth !== null && left !== undefined && right !== undefined) {
			width = item.width(availableWidth - left - right - item.margin.horizontal)
		}

		if (availableHeight !== null && top !== undefined && bottom !== undefined) {
			height = item.height(availableHeight - top - bottom - item.margin.vertical)
		}

		let size = item.measure(width, height)
		if (width === null && item.width(size.width) !== size.width) {
			width = item.width(size.width)
			size = item.measure(width, height)
		}

		if (height === null && item.height(size.height) !== size.height) {
			width ??= size.width
			height = item.height(size.height)
			size = item.measure(width, height)
		}

		return {width, height, size}
	}

	/** Align the whole union, preserving the relative placement of mixed anchors. */
	protected override arrangeContent(box: Readonly<Box>) {
		let direction = this.align.toAnchorVector()
		let target = box.anchorPointByVector(direction)
		let origin = this.measureContent().anchorPointByVector(direction)
		let shared = target.translateSelf(-origin.x, -origin.y)
		if (!this.anchor.equals(shared)) {
			this.anchor = Object.freeze(shared)
		}

		for (let child of this.children) {
			let item = new LayoutChild(child)
			let {width, height, size} = this.allocate(item, box.width, box.height)
			
			if (item.options.position) {
				let {left, right, top, bottom} = item.options.position
				let margin = item.margin
				let freeX = box.width - margin.horizontal - size.width
				let freeY = box.height - margin.vertical - size.height
				let x = left ?? (right === undefined ? freeX * direction.x : freeX - right)
				let y = top ?? (bottom === undefined ? freeY * direction.y : freeY - bottom)
				item.place(box.x + margin.left + x, box.y + margin.top + y, width, height)
			}
			else {
				let anchor = this.childAnchor(item, size)
				item.place(shared.x + size.x - anchor.x, shared.y + size.y - anchor.y, width, height)
			}
		}
	}
}
