import type {PaintElement} from '../core/nodes/element'


/** Retain declarative bindings across the element's connection-scoped listener cleanup. */
const BINDINGS = new WeakMap<PaintElement, Set<PaintEventBinding>>()


/** Install handlers before connection hooks can emit events. */
export function connectPaintEvents(element: PaintElement) {
	let bindings = BINDINGS.get(element)
	if (bindings) {
		for (let binding of bindings) {
			binding.connect()
		}
	}
}


/** One stable event listener that reads the latest handler in the original context. */
export class PaintEventBinding {

	/** Element owning the connection. */
	private element: PaintElement

	/** Event name checked by the template compiler. */
	private name: string

	/** Component that authored this handler. */
	private context: unknown

	/** Dynamic listener used by the forwarding function. */
	handler: ((...args: any[]) => unknown) | null | undefined

	constructor(element: PaintElement, name: string, context: unknown) {
		this.element = element
		this.name = name
		this.context = context

		let bindings = BINDINGS.get(element)
		if (!bindings) {
			BINDINGS.set(element, bindings = new Set())
		}

		bindings.add(this)
		if (element.connected) {
			this.connect()
		}
	}

	/** Restore one listener on each new connection. */
	connect() {
		this.element.on(this.name, this.forward, this)
	}

	/** Invoke the current callback with its lexical receiver. */
	private forward(...args: unknown[]) {
		return this.handler?.apply(this.context, args)
	}

	/** Stop forwarding even if this element is retained elsewhere. */
	dispose() {
		this.element.off(this.name, this.forward, this)
		BINDINGS.get(this.element)?.delete(this)
		this.handler = null
	}
}
