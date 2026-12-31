import {Box} from 'ff-kit'
import {spacing} from '../../core/spacing'
import {Layout} from './layout'


/** Normalize the union of authored geometry while retaining relative positions. */
export class Contain extends Layout {

	/** The union of transformed child bounds, independent of the allocated frame. */
	private union: Box | null = null

	/** @internal Clears the union when a measurement input changes. */
	override $invalidateMeasurement(alreadyQueued = false, placed = false): boolean {
		this.union = null
		return super.$invalidateMeasurement(alreadyQueued, placed)
	}

	/** Authored translations belong to the original composition. Layout shifts do not. */
	protected override measureContent(): Box {
		if (this.union) {
			return this.union
		}

		let union = Box.empty()

		for (let child of this.layoutChildren) {
			let box = child.measuredBox
			if (box) {
				let bounds = child.transform.transformBox(box)
				union.unionSelf(bounds.expandByBoxOffsetsSelf(spacing(child.layout?.margin)))
			}
		}

		this.union = union
		return union
	}

	/** Apply one shared correction to all children. */
	protected override arrangeContent(box: Readonly<Box>) {
		let union = this.measureContent()

		for (let child of this.layoutChildren) {
			child.$setLayoutSize(null, null)
			child.$setLayoutOffset(box.x - union.x, box.y - union.y)
		}
	}
}
