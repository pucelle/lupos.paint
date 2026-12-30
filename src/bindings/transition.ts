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

	/** Skips the provider and disconnect promise when the scene disables playback. */
	protected override play(phase: 'enter' | 'leave'): Promise<boolean> | undefined {
		if (this.transition.el.scene?.transitions.enabled) {
			return super.play(phase)
		}

		return undefined
	}

	/** Releases the provider and any retained frame. */
	dispose() {
		this.update(null)
	}
}


/** Public HTML-style name. Generated code uses the distinct name for mixed host modules. */
export {PaintTransitionBinding as TransitionBinding}
