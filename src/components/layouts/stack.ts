import {trackGetOne} from 'lupos'
import {Box, Direction, Point} from 'ff-kit'
import type {LayoutChild} from './helpers/layout-size'
import {Layout} from './layout'
import {NotificationKey} from '../../core/notification-keys'


/** Overlap children around a shared anchor or position them against the inner edges. */
export class Stack extends Layout {

	/** Authored translations are applied after alignment and allocation. */
	protected override get measuresTranslations(): boolean {
		return false
	}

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

	/** Shared anchor in local stack coordinates. */
	get alignedAnchor(): Readonly<Point> {
		trackGetOne(this, NotificationKey.AlignedAnchor)
		return this.anchor
	}

	/** Natural bounds and the most recent width-constrained anchor union. */
	private union: Box | null = null

	/** The constrained width and bounds after measurement. */
	private constrained: {width: number, bounds: Box} | null = null

	/**
	 * Clears the cached anchor bounds and returns whether invalidation should continue.
	 * @internal
	 */
	override $invalidateMeasurement(alreadyQueued = false, placed = false): boolean {
		this.union = null
		this.constrained = null
		return super.$invalidateMeasurement(alreadyQueued, placed)
	}

	/** Different anchors can make the minimum span larger than any single child. */
	protected override intrinsicContent(): {minWidth: number; maxWidth: number; minHeight: number; maxHeight: number} {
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
	protected override measureContent(width: number | null = null): Box {
		let natural = this.union ??= this.anchorBounds(false)
		if (width === null || width >= natural.width) {
			return natural
		}

		if (this.constrained?.width !== width) {
			this.constrained = {width, bounds: this.anchorBounds(false, width)}
		}

		return this.constrained.bounds
	}

	/** Normalize each footprint around its own anchor before combining margins. */
	private anchorBounds(minimum: boolean, width: number | null = null): Box {
		let union = Box.empty()

		for (let child of this.layoutChildren) {
			if (child.layout?.position) {
				continue
			}

			let item = this.layoutChild(child)

			let size = minimum
				? new Box(item.natural.x, item.natural.y, item.minWidth, item.minHeight)
				: this.allocate(item, width, null).size

			let anchor = this.childAnchor(item, size)
			let bounds = size.translate(-anchor.x, -anchor.y)
			union.unionSelf(bounds.expandByBoxOffsetsSelf(item.margin))
		}

		return union
	}

	/** Directions refer to the footprint. Explicit coordinates originate in child space. */
	private childAnchor(item: LayoutChild, size: Box): Point {
		let anchor = item.options.anchor ?? this.align
		if (anchor instanceof Direction) {
			return size.anchorPointAt(anchor)
		}

		let matrix = item.child.transform
		return matrix.transformPoint(anchor).translateSelf(-matrix.e, -matrix.f)
	}

	/** One exact dimension can establish the other through aspect ratio or wrapping. */
	private allocate(
		item: LayoutChild,
		availableWidth: number | null,
		availableHeight: number | null
	): {width: number | null; height: number | null; size: Box} {
		let {left, right, top, bottom} = item.options.position ?? {}
		let width: number | null = null
		let height: number | null = null

		if (availableWidth !== null && left !== undefined && right !== undefined) {
			width = item.width(availableWidth - left - right - item.margin.horizontal)
		}

		if (availableHeight !== null && top !== undefined && bottom !== undefined) {
			height = item.height(availableHeight - top - bottom - item.margin.vertical)
		}

		// Ordinary items may wrap at the offered width but never grow to fill spare space.
		if (availableWidth !== null && !item.options.position && item.options.shrink !== 0) {
			let space = Math.max(0, availableWidth - item.margin.horizontal)
			if (space < item.natural.width) {
				width = item.width(space)
			}
		}

		let size = item.measure(width, height)
		let limitedWidth = width ?? item.width(size.width)

		if (width === null && limitedWidth !== size.width) {
			width = limitedWidth
			size = item.measure(width, height)
		}

		let limitedHeight = height ?? item.height(size.height)

		if (height === null && limitedHeight !== size.height) {
			width ??= size.width
			height = limitedHeight
			size = item.measure(width, height)
		}

		return {width, height, size}
	}

	/** Align the whole union, preserving the relative placement of mixed anchors. */
	protected override arrangeContent(box: Readonly<Box>) {
		let direction = this.align.toAnchorVector()
		let target = box.anchorPointByVector(direction)
		let origin = this.measureContent(box.width).anchorPointByVector(direction)
		let shared = target.translateSelf(-origin.x, -origin.y)

		if (!this.anchor.equals(shared)) {
			this.geometryChanged(NotificationKey.AlignedAnchor, this.anchor)
			this.anchor = Object.freeze(shared)
		}

		for (let child of this.layoutChildren) {
			let item = this.layoutChild(child)
			let {width, height, size} = this.allocate(item, box.width, box.height)
			
			if (item.options.position) {
				let {left, right, top, bottom} = item.options.position
				let margin = item.margin
				let freeX = box.width - margin.horizontal - size.width
				let freeY = box.height - margin.vertical - size.height
				let x = left ?? (right === undefined ? freeX * direction.x : freeX - right)
				let y = top ?? (bottom === undefined ? freeY * direction.y : freeY - bottom)
				
				item.place(box.x + margin.left + x, box.y + margin.top + y, width, height, size)
			}
			else {
				let anchor = this.childAnchor(item, size)
				item.place(shared.x + size.x - anchor.x, shared.y + size.y - anchor.y, width, height, size)
			}
		}
	}
}
