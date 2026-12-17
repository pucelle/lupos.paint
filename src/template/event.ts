import type {PaintElement} from '../core/nodes/element'


/** Templates reconnect event listeners and custom bindings with their target. */
export interface PaintConnection {

	/** Start observing a live element. */
	connect(): void

	/** Release connection-scoped state before removal. */
	disconnect?(): void
}


/** Retain declarative bindings across the element's connection-scoped listener cleanup. */
const BINDINGS = new WeakMap<PaintElement, Set<PaintConnection>>()


/** Register a part before its element joins a scene. */
export function registerPaintConnection(element: PaintElement, part: PaintConnection) {
	let bindings = BINDINGS.get(element)
	if (!bindings) {
		BINDINGS.set(element, bindings = new Set())
	}
	bindings.add(part)

	if (element.connected && !element.disconnecting) {
		part.connect()
	}
}


/** Forget a discarded template even when its former element is retained. */
export function unregisterPaintConnection(element: PaintElement, part: PaintConnection) {
	BINDINGS.get(element)?.delete(part)
}


/** Stop bindings before connection-scoped listeners are cleared. */
export function disconnectPaintBindings(element: PaintElement) {
	let bindings = BINDINGS.get(element)
	if (bindings) {
		for (let binding of bindings) {
			binding.disconnect?.()
		}
	}
}


/** Install handlers before connection hooks can emit events. */
export function connectPaintBindings(element: PaintElement) {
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

		registerPaintConnection(element, this)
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
		unregisterPaintConnection(this.element, this)
		this.handler = null
	}
}
