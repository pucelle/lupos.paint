import {TransitionBindingBase} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import {Transition, TransitionInput} from '../transitions/transition'


/** A local or global entry and exit effect for any retained element. */
export class PaintTransitionBinding<E extends PaintElement = PaintElement> extends TransitionBindingBase<TransitionInput<E>> {

	/** Keep the final leave frame until the entire departing subtree is ready. */
	protected transition: Transition<E>

	constructor(el: E, _context: unknown, modifiers?: ('enter' | 'leave' | 'local' | 'global')[]) {
		super(modifiers)
		this.transition = new Transition(el, true)
	}

	/** Disabled scenes take the synchronous path through the Part lifecycle. */
	protected override play(phase: 'enter' | 'leave') {
		if (this.transition.el.scene?.transitions.enabled) {
			return super.play(phase)
		}
		return undefined
	}

	/** Release outstanding effects when a conditional binding is discarded. */
	dispose() {
		this.cancel()
	}
}


/** Public HTML-style name. Generated code uses the distinct name for mixed host modules. */
export {PaintTransitionBinding as TransitionBinding}
