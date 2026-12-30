import {Part, PartCallbackParameterMask} from 'lupos'
import {PaintElement} from '../core/nodes/element'
import {PaintProjectionSource, PaintProjectionInput} from '../template/projection'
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

	/** The template that owns the active element and its bindings. */
	private template?: PaintTemplate

	/** The calling template owns children independently of constructor identity. */
	private projectionSource?: PaintProjectionSource

	constructor(slot: PaintTemplateSlot) {
		this.slot = slot
	}

	/** Called after connection. Reconnects projected children when a cached branch returns. */
	afterConnectCallback(param: PartCallbackParameterMask | 0) {
		this.connected = true
		this.projectionSource?.afterConnectCallback(param)
	}

	/**
	 * Called before disconnection.
	 * Disconnects projected children while the slot handles the instance.
	 */
	beforeDisconnectCallback(param: PartCallbackParameterMask | 0): Promise<void> | void | undefined {
		this.connected = false
		return this.projectionSource?.beforeDisconnectCallback(param)
	}

	/** Update the dynamic component constructor. */
	update(type: ElementConstructor, result: PaintCompiledTemplateResult, children?: PaintProjectionInput) {
		if (this.template && this.type === type) {
			this.slot.updateExternalTemplate(this.template, result.values)

			if (children) {
				this.projectionSource!.update(children)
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

			if (this.projectionSource) {
				this.projectionSource.retarget(element)
			}
			else {
				this.projectionSource = new PaintProjectionSource(element)
			}

			this.projectionSource.update(children)
		}

		let template = result.maker.make(result.context, element)
		this.slot.updateExternalTemplate(template, result.values)

		this.template?.dispose()
		this.template = template
		this.type = type

		if (this.connected) {
			this.projectionSource?.afterConnectCallback(0)
		}
	}

	/** The enclosing template owns the insertion slot itself. */
	dispose() {
		this.template?.dispose()
		this.projectionSource?.dispose()
	}
}
