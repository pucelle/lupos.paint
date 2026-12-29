import {Part, PartCallbackParameterMask} from 'lupos'
import {PaintElement} from '../core/nodes/element'
import {PaintProjection, PaintProjectionInput} from '../template/projection'
import type {PaintTemplate} from '../template/template'
import type {PaintCompiledTemplateResult} from '../template/template-result-compiled'
import type {PaintTemplateSlot} from '../template/template-slot'


/** Dynamic tags, like static tags, construct a detached element without arguments. */
type ElementConstructor = new () => PaintElement


/** Retain the bindings for one constructor and let supplied content follow its replacement. */
export class PaintDynamicComponentBlock implements Part {

	/** Input bindings and projected children follow the active constructor. */
	private connected = false

	/** Insertion range owned by the containing template. */
	private slot: PaintTemplateSlot

	/** Constructor of the active element. */
	private type?: ElementConstructor

	/** Property and event instructions bound to the current element. */
	private bindings?: PaintTemplate

	/** The calling template owns children independently of constructor identity. */
	private projection?: PaintProjection

	constructor(slot: PaintTemplateSlot) {
		this.slot = slot
	}

	/** An already selected constructor can return from a cached branch. */
	afterConnectCallback(param: PartCallbackParameterMask | 0) {
		this.connected = true
		this.projection?.afterConnectCallback(param)
	}

	/** The slot disconnects the instance. This block owns the projection. */
	beforeDisconnectCallback(param: PartCallbackParameterMask | 0) {
		this.connected = false
		return this.projection?.beforeDisconnectCallback(param)
	}

	/** Initialize new inputs before mounting and release listeners only after replacement. */
	update(type: ElementConstructor, result: PaintCompiledTemplateResult, children?: PaintProjectionInput) {
		if (this.bindings && this.type === type) {
			this.slot.updateExternalTemplate(this.bindings, result.values)

			if (children) {
				this.projection!.update(children)
			}
			return
		}

		let element = new type()
		if (!(element instanceof PaintElement)) {
			throw new TypeError('A dynamic paint constructor must create a PaintElement.')
		}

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

		let bindings = result.maker.make(result.context, element)
		this.slot.updateExternalTemplate(bindings, result.values)

		this.bindings?.dispose()
		this.bindings = bindings
		this.type = type

		if (this.connected) {
			this.projection?.afterConnectCallback(0)
		}
	}

	/** The enclosing template owns the insertion slot itself. */
	dispose() {
		this.bindings?.dispose()
		this.projection?.dispose()
	}
}


export {PaintDynamicComponentBlock as PaintDynamicComponent}
