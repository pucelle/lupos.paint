import {Binding, BindingConstructor, Disposable, PartDelegator, RefCallback} from 'lupos'
import type {PaintElement} from '../core/nodes/element'


/** A conditional binding follows the physical connection of its target. */
export class PaintPartDelegator extends PartDelegator implements Disposable {

	constructor(
		type: BindingConstructor<PaintElement>,
		element: PaintElement,
		context: unknown,
		modifiers?: string[],
		onUpdated?: RefCallback<Binding>
	) {
		super(() => new type(element, context, modifiers), onUpdated)
	}

	/** Deactivate the current binding when its template is discarded. */
	dispose() {
		this.update(false)
	}
}
