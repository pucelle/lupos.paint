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

	/** Whether the block is connected and can activate projected children. */
	private connected = false

	/** Insertion range owned by the containing template. */
	private slot: PaintTemplateSlot

	/** The constructor of the active element. */
	private type?: ElementConstructor

	/** Property and event instructions bound to the current element. */
	private bindings?: PaintTemplate

	/** The calling template owns children independently of constructor identity. */
	private projection?: PaintProjection

	constructor(slot: PaintTemplateSlot) {
		this.slot = slot
	}

	/** Called after connection. Reconnects projected children when a cached branch returns. */
	afterConnectCallback(param: PartCallbackParameterMask | 0) {
		this.connected = true
		this.projection?.afterConnectCallback(param)
	}

	/**
	 * Called before disconnection.
	 * Disconnects projected children while the slot handles the instance.
	 */
	beforeDisconnectCallback(param: PartCallbackParameterMask | 0) {
		this.connected = false
		return this.projection?.beforeDisconnectCallback(param)
	}

	/** Update the dynamic component constructor. */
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
