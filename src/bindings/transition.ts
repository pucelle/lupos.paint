import {WeakSetMap} from 'ff-kit'
import {Part, PartPositionType, TransitionBindingBase} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import {Transition, TransitionInput} from '../transitions/transition'


/** Only explicit scene removal needs to find transitions by physical target. */
const TRANSITIONS = new WeakSetMap<PaintElement, Part>()


/** @internal Collect transitions in scene order using the flat template part format. */
export function collectTransitionParts(
	element: PaintElement,
	parts: (Part | PartPositionType)[] = [],
	position = PartPositionType.DirectChildNode
) {
	let effects = TRANSITIONS.get(element)
	if (effects) {
		for (let effect of effects) {
			parts.push(effect, position)
		}
	}

	if (element.isGroup()) {
		for (let child of element.$children) {
			collectTransitionParts(child, parts, PartPositionType.Normal)
		}
	}

	return parts
}


/** A local or global entry and exit effect for any retained element. */
export class PaintTransitionBinding<E extends PaintElement = PaintElement> extends TransitionBindingBase<TransitionInput<E>> {

	/** Keep the final leave frame until the entire departing subtree is ready. */
	protected transition: Transition<E>

	constructor(el: E, _context: unknown, modifiers?: ('enter' | 'leave' | 'local' | 'global')[]) {
		super(modifiers)
		this.transition = new Transition(el, true)

		TRANSITIONS.add(el, this)
	}

	/** Disabled scenes take the synchronous path through the Part lifecycle. */
	protected override play(phase: 'enter' | 'leave') {
		if (this.transition.el.scene?.transitions.enabled) {
			return super.play(phase)
		}

		return undefined
	}

	/** Clear the input in case an earlier leave callback disposes this binding during dispatch. */
	dispose() {
		TRANSITIONS.delete(this.transition.el, this)
		this.update(null)
	}
}


/** Public HTML-style name. Generated code uses the distinct name for mixed host modules. */
export {PaintTransitionBinding as TransitionBinding}
