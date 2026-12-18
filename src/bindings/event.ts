import {GestureEvents, ObjectUtils} from 'ff-kit'
import {PaintGestureEvents} from '../events'
import {EventModifiers, type EventKeys, type Part} from 'lupos'
import type {PaintElement, PaintElementEvents} from '../core/nodes/element'
import type {PaintElementEvent, PaintInteractEvents, PaintMouseEvent, PaintWheelEvent} from '../events'
import {registerPaintConnection, unregisterPaintConnection} from './connection'


/** Recover the complete interaction, transition and component event map. */
type EventsOf<T> = T extends PaintElement<infer E> ? PaintElementEvents<E> : never


/** Paint has no DOM capture or passive registration phase. */
export type PaintEventModifier<K extends string> = 'once' | (K extends keyof PaintInteractEvents
	? 'self' | 'prevent' | 'stop' | (K extends 'wheel' ? 'up' | 'down'
		: K extends GestureEvents.EventType | `touch${string}` ? never
		: keyof typeof EventModifiers.BUTTON_NAME_MODIFIERS | EventKeys.ControlKeyCode)
	: never)


/** Dynamic listener options, applied after filters match. */
export interface PaintEventOptions {

	/** Consume the first matching dispatch on this connection. */
	once?: boolean
}


/** Gesture names accept recognition thresholds in addition to once. */
type OptionsFor<K> = PaintEventOptions & (K extends GestureEvents.EventType ? GestureEvents.Options : {})


/** One stable forwarding listener for a dynamic event name. */
export class PaintOnBinding<T extends PaintElement = PaintElement> implements Part {

	/** Actual scene element receiving the event. */
	protected element: PaintElement<any>

	/** Current registration, independent of the callback identity. */
	private name?: string

	/** Gesture configuration is compared separately from callback identity. */
	private options?: GestureEvents.Options

	/** Original template receiver. */
	private context: unknown

	/** Modifiers given on the binding name. */
	private defaults: readonly string[]

	/** Current event filters and propagation rules. */
	private modifiers: readonly string[] = []

	/** Apply once after all filters, including self, have matched. */
	private once = false

	/** A consumed registration stays inactive until reconnect or reconfiguration. */
	private consumed = false

	/** Connection state for event name changes. */
	private connected = false

	/** Current callback, also assigned by static event slots. */
	handler: ((...args: any[]) => unknown) | null | undefined

	constructor(element: T, context: unknown, modifiers: string[] = []) {
		this.element = element
		this.context = context
		this.defaults = modifiers
	}

	/** Type the payload from the target's EventFirer map. */
	update<K extends keyof EventsOf<T> & string>(
		name: K,
		handler: EventsOf<T>[K] | null | undefined,
		options?: OptionsFor<K>,
		modifiers?: readonly PaintEventModifier<K>[]
	) {
		this.configure(name, modifiers ? [...this.defaults, ...modifiers] : this.defaults, options)
		this.handler = handler as typeof this.handler
	}

	/** Rebind only when the event name or registration semantics change. */
	protected configure(name: string, modifiers: readonly string[], options?: PaintEventOptions & GestureEvents.Options) {
		let {once = false, ...settings} = options ?? {}
		once ||= modifiers.includes('once')

		let gesture = GestureEvents.hasType(name) ? settings : undefined
		
		if (name === this.name && once === this.once && modifiers.length === this.modifiers.length
			&& ObjectUtils.deepEqual(gesture, this.options, 1)
			&& modifiers.every((value, index) => value === this.modifiers[index])) {
			return
		}

		if (this.connected && this.name) {
			this.unbind()
		}

		this.options = gesture
		this.name = name
		this.modifiers = modifiers
		this.once = once
		this.consumed = false

		if (this.connected) {
			this.bind()
		}
	}

	/** Gesture options affect recognition before the event reaches the forwarding handler. */
	private bind() {
		let name = this.name!
		if (GestureEvents.hasType(name)) {
			PaintGestureEvents.on(this.element, name, this.forward, this, this.options)
		}
		else {
			this.element.on(name, this.forward, this)
		}
	}

	/** Release the previous registration before changing its name or thresholds. */
	private unbind() {
		let name = this.name!
		if (GestureEvents.hasType(name)) {
			PaintGestureEvents.off(this.element, name, this.forward, this)
		}
		else {
			this.element.off(name, this.forward, this)
		}
	}

	/** Restore a single listener when the target reconnects. */
	afterConnectCallback() {
		if (!this.connected && this.name) {
			this.connected = true
			this.consumed = false
			this.bind()
		}
	}

	/** Release the original registration before physical removal. */
	beforeDisconnectCallback() {
		if (this.connected && this.name) {
			this.unbind()
			this.connected = false
		}
	}

	/** Consume once before user code can recursively fire the event. */
	private forward(...args: unknown[]) {
		if (!this.connected || this.consumed || !this.handler) {
			return
		}

		if (this.modifiers.length && !this.matches(args[0] as PaintElementEvent)) {
			return
		}

		if (this.once) {
			this.consumed = true
			this.unbind()
		}

		return this.handler.apply(this.context, args)
	}

	/** Custom events allow once without interpreting their arbitrary payload as input. */
	private matches(event: PaintElementEvent) {
		let modifiers = this.modifiers
		if (modifiers.every(value => value === 'once')) {
			return true
		}

		let wheel = modifiers.find(value => value === 'up' || value === 'down')
		if (wheel && !EventModifiers.wheelEventFilter(event as PaintWheelEvent, [wheel])) {
			return false
		}

		if (!EventModifiers.mouseEventFilter((event as PaintMouseEvent).originalEvent, modifiers)) {
			return false
		}

		return EventModifiers.applyEventModifiers(this.element, event, modifiers)
	}
}


/** A statically named event registers directly with the element's listener lifecycle. */
export class PaintEventBinding extends PaintOnBinding {

	constructor(element: PaintElement<any>, name: string, context: unknown, modifiers: string[] = []) {
		super(element, context)
		this.configure(name, modifiers)
		registerPaintConnection(element, this, true)
	}

	/** Support callers using the original connection hook. */
	connect() {
		this.afterConnectCallback()
	}

	/** Stop forwarding even if this element is retained elsewhere. */
	dispose() {
		this.beforeDisconnectCallback()
		unregisterPaintConnection(this.element, this)
		this.handler = null
	}
}


/** Compiler entries contain an event name, a receiver method and optional modifiers. */
type EventEntry = string | ((...args: any[]) => unknown) | string[]


/** Share one connection and disposal record for stable methods on the same element. */
export class PaintEvents implements Part {

	/** Target whose physical connection owns the registrations. */
	private element: PaintElement<any>

	/** The generated array is unique to this instance and becomes the registration list. */
	private entries: (EventEntry | PaintOnBinding)[]

	/** Keep the receiver only until the first connection installs forwarding callbacks. */
	private context: unknown
	private prepared = false

	/** A dispatch snapshot may outlive a synchronous removal. */
	private connected = false

	constructor(element: PaintElement<any>, context: unknown, entries: EventEntry[]) {
		this.element = element
		this.entries = entries
		this.context = context
		registerPaintConnection(element, this, true)
	}

	/** Compact each name, method and optional modifier list into a listener pair. */
	private prepare() {
		let entries = this.entries
		let context = this.context
		let position = 0

		for (let i = 0; i < entries.length;) {
			let name = entries[i++] as string
			let handler = entries[i++] as (...args: any[]) => unknown

			entries[position++] = name

			if (Array.isArray(entries[i])) {
				let listener = new PaintOnBinding<PaintElement<any>>(this.element, context, entries[i++] as string[])
				listener.update(name, handler)
				entries[position++] = listener
			}
			else {
				// Keep imperative registrations of the same receiver and method independent.
				entries[position++] = (...args: any[]) => {
					if (this.connected) {
						handler.apply(context, args)
					}
				}
			}
		}

		entries.length = position
		this.context = null
		this.prepared = true
	}

	/** Restore once state and subscriptions on each physical connection. */
	afterConnectCallback() {
		if (!this.prepared) {
			this.prepare()
		}

		this.setConnected(true)
	}

	/** Remove the group only when the element physically disconnects. */
	beforeDisconnectCallback() {
		this.setConnected(false)
	}

	/** Default gesture channels share the element's ordinary event map. */
	private setConnected(connected: boolean) {
		if (this.connected === connected) {
			return
		}

		this.connected = connected

		for (let i = 0; i < this.entries.length; i += 2) {
			let name = this.entries[i] as string
			let listener = this.entries[i + 1]
			
			if (listener instanceof PaintOnBinding) {
				if (connected) {
					listener.afterConnectCallback()
				}
				else {
					listener.beforeDisconnectCallback()
				}
			}
			else if (connected) {
				this.element.on(name, listener, this)
			}
			else {
				this.element.off(name, listener, this)
			}
		}
	}

	/** Discard all callbacks even if a consumer retains the element. */
	dispose() {
		this.beforeDisconnectCallback()
		unregisterPaintConnection(this.element, this)
		this.entries.length = 0
		this.context = null
	}
}
