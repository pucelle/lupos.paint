import {Box} from 'ff-kit'
import {spacing} from './helpers/spacing'
import {Layout} from './layout'


/** Normalize the union of authored geometry while retaining relative positions. */
export class Contain extends Layout {

	/** Authored translations belong to the original composition. Layout shifts do not. */
	protected override measureContent() {
		let union = Box.empty()

		for (let child of this.children) {
			if (child.measuredBox) {
				let bounds = child.transform.transformBox(child.measuredBox)
				union.unionSelf(bounds.expandByBoxOffsets(spacing(child.layout?.margin)))
			}
		}

		return union
	}

	/** Apply one shared correction to all children. */
	protected override arrangeContent(box: Readonly<Box>) {
		let union = this.measureContent()
		
		for (let child of this.children) {
			child.$setLayoutSize(null, null)
			child.$setLayoutOffset(box.x - union.x, box.y - union.y)
		}
	}
}
