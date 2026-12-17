import {defineElement} from '../core/base/define'
import {PaintElement} from '../core/base'
import {PaintGroupElement} from './group'


/** 
 * As a slot, if exist,
 * will contain all the elements that was wrapped by current component element,
 * before the component was initialized.
 */
export class PaintSlotElement extends PaintGroupElement {

	protected onConnected() {
		let context: PaintElement | null = this.parent

		while (context) {
			if (context.isComponentType()) {
				break
			}
			
			context = context.parent
		}

		if (!context) {
			throw new Error(`"<slot>" elements must be contained by a component as it's ancestor!`)
		}
		
		this.append(...context.__slotElements)
	}
}

defineElement('slot', PaintSlotElement)