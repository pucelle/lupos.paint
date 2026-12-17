import {PaintElement} from '../core/nodes/element'
import {PaintProjection, PaintProjectionInput} from './projection'
import {PaintTemplate, PaintTemplateResult} from './template'
import type {PaintTemplateSlot} from './template-slot'


/** Dynamic tags, like static tags, construct a detached element without arguments. */
type ElementConstructor = new () => PaintElement


/** Retain the bindings for one constructor and let supplied content follow its replacement. */
export class PaintDynamicComponent {

	/** Insertion range owned by the containing template. */
	private slot: PaintTemplateSlot

	/** Last successful constructor and its instance. */
	private type?: ElementConstructor
	private element?: PaintElement

	/** Property and event instructions bound to the current element. */
	private bindings?: PaintTemplate

	/** The calling template owns children independently of constructor identity. */
	private projection?: PaintProjection

	constructor(slot: PaintTemplateSlot) {
		this.slot = slot
	}

	/** Initialize new inputs before mounting and release listeners only after replacement. */
	update(type: ElementConstructor, result: PaintTemplateResult, children?: PaintProjectionInput) {
		if (this.bindings && this.type === type) {
			this.bindings.update(result)
			if (children) {
				this.projection!.update(children)
			}
			return
		}

		let element = new type()
		if (!(element instanceof PaintElement)) {
			throw new TypeError('A dynamic paint constructor must create a PaintElement.')
		}

		let bindings = new PaintTemplate(result, element)
		try {
			if (children) {
				if (!element.isGroup()) {
					throw new TypeError('A dynamic paint tag with children must create a PaintGroup.')
				}

				if (this.projection) {
					this.projection.retarget(element)
				}
				else {
					this.projection = new PaintProjection(element)
				}
				this.projection.update(children)
			}

			this.slot.update(element)
		}
		catch (error) {
			bindings.dispose()
			if (this.element?.isGroup()) {
				this.projection?.retarget(this.element)
			}
			throw error
		}

		this.bindings?.dispose()
		this.bindings = bindings
		this.type = type
		this.element = element
	}

	/** The enclosing template owns the insertion slot itself. */
	dispose() {
		this.bindings?.dispose()
		this.projection?.dispose()
	}
}
