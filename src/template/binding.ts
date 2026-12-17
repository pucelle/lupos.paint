import type {PaintElement} from '../core/nodes/element'
import {registerPaintConnection, unregisterPaintConnection} from './event'


/** A lexical binding constructor receives its target and the authoring component. */
export interface PaintBinding<T = unknown> {

	/** Apply current parameters before the first connection and on subsequent changes. */
	update(value: T, ...rest: any[]): void

	/** Start observing the attached target. */
	connect?(): void

	/** Pause when cached, removed, or disabled. */
	disconnect?(): void

	/** Release resources permanently. */
	dispose?(): void
}


/** Compiler-created owner of a normal or conditional binding. */
export class PaintBindingPart {

	/** Constructor resolved in the template's lexical scope. */
	private type: new (element: PaintElement, context: unknown) => PaintBinding<any>

	/** Physical target for this use of the binding. */
	private element: PaintElement

	/** Original template receiver. */
	private context: unknown

	/** Conditional bindings have no instance while disabled. */
	private instance?: PaintBinding<any>

	/** Track connection independently from the element during disposal. */
	private active = false

	constructor(type: PaintBindingPart['type'], element: PaintElement, context: unknown) {
		this.type = type
		this.element = element
		this.context = context
	}

	/** A disabled conditional binding releases the old instance immediately. */
	update(args: readonly unknown[] | null) {
		if (args === null) {
			this.dispose()
			return
		}

		let first = !this.instance
		let instance = this.instance ??= new this.type(this.element, this.context)

		try {
			instance.update(...args as [unknown, ...unknown[]])
			if (first) {
				registerPaintConnection(this.element, this)
			}
		}
		catch (error) {
			if (first) {
				this.dispose()
			}
			throw error
		}
	}

	/** Reconnect the same instance after a cached branch is restored. */
	connect() {
		if (!this.active && this.instance) {
			this.active = true
			this.instance.connect?.()
		}
	}

	/** Release connection-specific resources once per attachment. */
	disconnect() {
		if (this.active) {
			this.active = false
			this.instance?.disconnect?.()
		}
	}

	/** Remove the registration even if another node retains the target. */
	dispose() {
		if (this.instance) {
			unregisterPaintConnection(this.element, this)
			this.disconnect()
			this.instance.dispose?.()
			this.instance = undefined
		}
	}
}
