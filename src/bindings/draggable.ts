import type {Binding, Part} from 'lupos'
import {ViewDragger, type ViewDraggerOptions} from '../controls/drag'
import type {PaintElement} from '../core'


/** Lexical :draggable binding. A binding reference exposes the current dragger. */
export class draggable implements Binding<[ViewDraggerOptions | boolean]>, Part {

	/** Connection-scoped dragger. */
	dragger?: ViewDragger

	/** Element retained across cached template connections. */
	private element: PaintElement
	private active = false
	private options: ViewDraggerOptions | false = {}

	constructor(element: PaintElement) {
		this.element = element
	}

	/** Reconfigure without interrupting an active gesture. */
	update(value: ViewDraggerOptions | boolean = true) {
		this.options = value === true ? {} : value
		this.sync()
	}

	/** Start when the template becomes live. */
	afterConnectCallback() {
		this.active = true
		this.sync()
	}

	/** Release capture before removal. */
	beforeDisconnectCallback() {
		this.active = false
		this.sync()
	}

	/** Bind at most once per connection. */
	private sync() {
		if (this.active && this.options) {
			this.dragger ??= new ViewDragger(this.element, this.options)
			this.dragger.options = this.options
		}
		else {
			this.dragger?.dispose()
			this.dragger = undefined
		}
	}
}
