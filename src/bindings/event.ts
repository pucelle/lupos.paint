import type {Part} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import {registerPaintConnection, unregisterPaintConnection} from './connection'


/** One stable event listener that reads the latest handler in the original context. */
export class PaintEventBinding implements Part {

	/** Element owning the connection. */
	private element: PaintElement<any>

	/** Event name checked by the template compiler. */
	private name: string

	/** Component that authored this handler. */
	private context: unknown

	/** Dynamic listener used by the forwarding function. */
	handler: ((...args: any[]) => unknown) | null | undefined

	constructor(element: PaintElement<any>, name: string, context: unknown) {
		this.element = element
		this.name = name
		this.context = context

		registerPaintConnection(element, this, true)
	}

	/** Restore one listener on each new connection. */
	afterConnectCallback() {
		this.element.on(this.name, this.forward, this)
	}

	/** Support callers compiled before parts shared the HTML lifecycle. */
	connect() {
		this.afterConnectCallback()
	}

	/** Release listeners before the owning element disconnects. */
	beforeDisconnectCallback() {
		this.element.off(this.name, this.forward, this)
	}

	/** Invoke the current callback with its lexical receiver. */
	private forward(...args: unknown[]) {
		return this.handler?.apply(this.context, args)
	}

	/** Stop forwarding even if this element is retained elsewhere. */
	dispose() {
		this.beforeDisconnectCallback()
		unregisterPaintConnection(this.element, this)
		this.handler = null
	}
}
