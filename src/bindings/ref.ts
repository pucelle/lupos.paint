import {type Binding, DIRECT_PART_CHANGE, RefBindingBase} from 'lupos'
import {PaintElement} from '../core/nodes/element'


/** A Paint component is itself an element. Binding references follow the actual lexical instance. */
export class PaintRefBinding extends RefBindingBase<PaintElement | Binding> {

	constructor(element: PaintElement | null, context: unknown) {
		super(context)
		this.setRefValue(element)
	}

	/** Release the callback even when another owner retains the element. */
	dispose() {
		this.beforeDisconnectCallback(DIRECT_PART_CHANGE)
		this.setRefValue(null)
	}
}
