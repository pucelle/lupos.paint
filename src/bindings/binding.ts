import {Binding, BindingConstructor, Disposable, Part, PartDelegator} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import {registerPaintConnection, unregisterPaintConnection} from './event'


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

	constructor(type: BindingConstructor<PaintElement, unknown, PaintBinding<any>>, element: PaintElement, context: unknown) {
		super(() => {
			let instance = this.instance = new type(element, context)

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
		registerPaintConnection(element, this)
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

		if (!activated) {
			this.release()
		}
	}

	/** Forget the delegate so reactivation constructs a fresh binding. */
	private release() {
		let instance = this.instance
		this.binding = null
		this.instance = undefined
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
