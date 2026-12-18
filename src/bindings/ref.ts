import {RefBindingBase} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import type {PaintBinding, PaintPartDelegator} from './binding'
import {registerPaintConnection, unregisterPaintConnection} from './connection'


/** A Paint component is itself an element. Binding references follow the actual lexical instance. */
export class PaintRefBinding extends RefBindingBase<PaintElement | PaintBinding<any>> {

	/** Connection owner, independent of the referenced binding's guard. */
	private element: PaintElement

	/** Previous binding on this element, if requested. */
	private source?: PaintPartDelegator

	constructor(element: PaintElement, context: unknown, source?: PaintPartDelegator) {
		super(context)

		this.element = element
		this.source = source

		if (source) {
			source.$setReference(this)
		}
		else {
			this.setRefValue(element)
		}

		registerPaintConnection(element, this)
	}

	/** Release the callback even when another owner retains the element. */
	dispose() {
		unregisterPaintConnection(this.element, this)
		
		this.source?.$setReference(undefined)
		this.beforeDisconnectCallback(0)
		this.setRefValue(null)
	}
}
