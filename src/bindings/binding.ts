import {PaintOnBinding} from './event'
import type {PaintRefBinding} from './ref'
import {Binding, BindingConstructor, Disposable, Part, PartCallbackParameterMask, PartDelegator, TransitionBindingBase} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import {registerPaintConnection, unregisterPaintConnection} from './connection'


/** A lexical binding receives its target element and the original template receiver. */
export interface PaintBinding<T = unknown> extends Binding<[T, ...any[]]>, Partial<Part>, Partial<Disposable> {

	/** Apply current parameters before the first connection and on subsequent changes. */
	update(value: T, ...rest: any[]): void

	/** Compatibility hook for bindings using the original Paint API. */
	connect?(): void

	/** Compatibility hook for bindings using the original Paint API. */
	disconnect?(): void
}


/** The shared delegator manages activation. Paint releases disabled instances permanently. */
export class PaintPartDelegator extends PartDelegator implements Disposable {

	/** Target whose connection determines the lifetime of this part. */
	private element: PaintElement

	/** Current lexical instance, including optional permanent cleanup. */
	private instance?: PaintBinding<any>

	/** A following :ref.binding observes the lexical instance, never the lifecycle adapter. */
	private reference?: PaintRefBinding

	constructor(type: BindingConstructor<PaintElement, unknown, PaintBinding<any>>, element: PaintElement, context: unknown, modifiers?: string[]) {
		super(() => {
			let instance = this.instance = new type(element, context, modifiers)

			return {
				afterConnectCallback: param => {
					if (instance.afterConnectCallback) {
						instance.afterConnectCallback(param)
					}
					else {
						instance.connect?.()
					}
				},
				beforeDisconnectCallback: param => {
					if (instance.beforeDisconnectCallback) {
						return instance.beforeDisconnectCallback(param)
					}
					instance.disconnect?.()
				},
			}
		})
		
		this.element = element
		registerPaintConnection(element, this, type === PaintOnBinding)
	}

	/** @internal Attach the reference even if the guard is initially false. */
	$setReference(reference?: PaintRefBinding) {
		this.reference = reference
		reference?.setRefValue(this.instance ?? null)
	}

	/** Conditional bindings can have a guard with zero arguments. */
	protected override updateBinding(params: unknown[]) {
		this.instance!.update(...params as [unknown, ...unknown[]])
	}

	/** A failed first update cannot leave a partially initialized binding registered. */
	override update(activated: boolean, ...params: unknown[]) {
		let first = !this.binding
		try {
			super.update(activated, ...params)
		}
		catch (error) {
			if (first) {
				this.release()
			}
			throw error
		}

		if (activated) {
			this.reference?.setRefValue(this.instance!)
		}
		else {
			this.release()
		}
	}

	/** A cached exit can hold its last frame past the end of its Part promise. */
	override beforeDisconnectCallback(param: PartCallbackParameterMask | 0) {
		let wait = super.beforeDisconnectCallback(param)
		if (param & PartCallbackParameterMask.MoveImmediately && this.instance instanceof TransitionBindingBase) {
			this.instance.cancel()
		}

		return wait
	}

	/** Forget the delegate so reactivation constructs a fresh binding. */
	private release() {
		let instance = this.instance
		this.binding = null
		this.instance = undefined
		this.reference?.setRefValue(null)
		instance?.dispose?.()
	}

	/** Unregister even if another component retains the original element. */
	dispose() {
		unregisterPaintConnection(this.element, this)
		this.update(false)
	}
}


/** Accept the argument array emitted by older paint compilers. */
export class PaintBindingPart extends PaintPartDelegator {

	override update(args: boolean | readonly unknown[] | null, ...params: unknown[]) {
		if (typeof args === 'boolean') {
			super.update(args, ...params)
		}
		else {
			super.update(args !== null, ...args ?? [])
		}
	}
}
