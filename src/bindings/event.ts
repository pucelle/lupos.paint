import {GestureEvents, ObjectUtils} from 'ff-kit'
import {PaintGestureEvents} from '../events'
import {isPaintInput} from '../events/input-types'
import {EventModifiers, PartCallbackParameterMask, type EventHandler, type EventKeys, type Part} from 'lupos'
import type {PaintElement, PaintElementEvents} from '../core/nodes/element'
import type {PaintElementEvent, PaintInteractEvents, PaintMouseEvent} from '../events'


/** Recover the complete interaction, transition and component event map. */
type EventsOf<T> = T extends PaintElement<infer E> ? PaintElementEvents<E> : never


/** Paint has no DOM capture or passive registration phase. */
export type PaintEventModifier<K extends string> = 'once' | (K extends keyof PaintInteractEvents
	? 'self' | 'prevent' | 'stop' | (K extends 'wheel' ? 'up' | 'down'
		: K extends GestureEvents.EventType | `touch${string}` ? never
		: keyof typeof EventModifiers.BUTTON_NAME_MODIFIERS | EventKeys.ControlKeyCode)
	: never)


/** Dynamic listener options for `PaintOnBinding`. */
export interface PaintEventOptions {

	/** Consume the first matching dispatch for this binding, including across remounts. */
	once?: boolean
}


/** Gesture names accept recognition thresholds in addition to once. */
type OptionsFor<K> = PaintEventOptions & (K extends GestureEvents.EventType ? GestureEvents.Options : {})


/** Reused by ordinary bindings without fixed modifiers. */
const NO_MODIFIERS: readonly string[] = []


/** Omitted gesture settings and an explicit empty object have the same lifetime. */
const DEFAULT_GESTURE_OPTIONS: GestureEvents.Options = {}


/**
 * To bind with a dynamic event in a template,
 * Like `:on=${'click', ...}`
 */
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
	private defaults: EventModifiers.Names

	/** Current event filters and propagation rules. */
	private modifiers?: readonly string[]

	/** Only modified input needs prepared filters. Custom once payloads can be arbitrary. */
	private filters?: EventModifiers.Prepared

	/** Apply once after all filters, including self, have matched. */
	private once = false

	/** Only a new event configuration can rearm a consumed binding. */
	private consumed = false

	/** Connection state for event name changes. */
	protected connected = false

	/** A listener can stay registered while its binding is disconnected. */
	private bound = false

	/** Current callback, also assigned by static event slots. */
	handler: EventHandler | null | undefined

	constructor(element: T, context: unknown, modifiers: readonly string[] = NO_MODIFIERS) {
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
		this.configure(name, modifiers, options)
		this.handler = handler as typeof this.handler
	}

	/** Rebind only when the event name or registration semantics change. */
	protected configure(name: string, modifiers?: EventModifiers.Names, options?: PaintEventOptions & GestureEvents.Options) {
		let once = !!options?.once || this.defaults.includes('once') || !!modifiers?.includes('once')
		let gesture = options && GestureEvents.hasType(name) ? options : undefined

		// Removing once already creates the registration snapshot.
		let settings: GestureEvents.Options | undefined
		if (gesture && 'once' in gesture) {
			let {once: _, ...rest} = gesture
			settings = rest
		}

		if (name === this.name && once === this.once
			&& EventModifiers.sameNames(this.modifiers, modifiers, this.defaults)
			&& ObjectUtils.deepEqual(
				settings ?? gesture ?? DEFAULT_GESTURE_OPTIONS,
				this.options ?? DEFAULT_GESTURE_OPTIONS,
				1
			)
		) {
			return
		}

		this.unbind()

		// A compiled list is immutable. Dynamic modifiers still need a private snapshot.
		let names = this.defaults
		if (modifiers?.length) {
			names = !names.length && modifiers.prepared ? modifiers : [...names, ...modifiers]
		}

		this.options = settings ?? (gesture && {...gesture})
		this.name = name
		this.modifiers = names

		this.filters = names.length && (!once || names.some(name => name !== 'once'))
			? names.prepared ?? EventModifiers.prepare(names)
			: undefined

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

		this.bound = true
	}

	/** Release the previous registration before changing its name or thresholds. */
	private unbind() {
		if (!this.bound) {
			return
		}

		this.bound = false
		removeListener(this.element, this.name!, this.forward, this)
	}

	/** Restore only registrations that were released and have not fired once. */
	afterConnectCallback() {
		if (!this.connected && this.name) {
			this.connected = true

			if (!this.bound && !this.consumed) {
				this.bind()
			}
		}
	}

	/** Physical moves preserve listener order and consumed once handlers. */
	beforeDisconnectCallback(param: PartCallbackParameterMask | 0 = 0) {
		if (!(param & PartCallbackParameterMask.MoveImmediately)) {
			this.unbind()
		}
		
		this.connected = false
	}

	/** Permanently release the registration even when detached. */
	dispose() {
		this.unbind()
		this.connected = false
		this.handler = null
	}

	/** Consume once before user code can recursively fire the event. */
	private forward(...args: unknown[]) {
		if (!this.connected || this.consumed || !this.handler || !this.element.$scene) {
			return
		}

		if (this.filters) {
			let event = args[0] as PaintMouseEvent
			if (!EventModifiers.applyPrepared(this.element, event, this.filters, event.originalEvent)) {
				return
			}
		}

		if (this.once) {
			this.consumed = true
			this.unbind()
		}

		return this.handler.apply(this.context, args)
	}
}


/** Cancel pending recognition when the last listener for a gesture is removed. */
function removeListener(element: PaintElement<any>, name: string, handler: EventHandler, scope: object) {
	if (GestureEvents.hasType(name)) {
		PaintGestureEvents.off(element, name, handler, scope)
	}
	else {
		element.off(name, handler, scope)
	}
}


/**
 * Compile from a fixed event name binding with a handler supplied by the template,
 * Like `@click=${...}`.
 */
export class PaintEventBinding extends PaintOnBinding {

	constructor(
		element: PaintElement<any>,
		name: string,
		context: unknown,
		modifiers?: EventModifiers.Names
	) {
		super(element, context)
		this.configure(name, modifiers)
	}
}


/** Compiler entries contain an event name, a receiver method and optional modifiers. */
type EventEntry = string | EventHandler | EventModifiers.Names


/** Share one connection and disposal record for stable methods on the same element. */
export class PaintEvents implements Part {

	/** Target whose physical connection owns the registrations. */
	private element: PaintElement<any>

	/** Reuse the compiler's array for name and listener pairs. */
	private entries: (EventEntry | PaintOnBinding)[]

	/** Original receiver, released after preparing the forwarding callbacks. */
	private context: unknown

	/** Undefined until the compiler entries have been installed. */
	private connected?: boolean

	constructor(element: PaintElement<any>, context: unknown, entries: EventEntry[]) {
		this.element = element
		this.entries = entries
		this.context = context
	}

	/** Install once and keep the original order across physical moves. */
	afterConnectCallback() {
		if (this.connected === undefined) {
			this.prepare()
		}

		this.connected = true
	}

	/** Use one forwarding function for ordinary methods, including default gestures. */
	private prepare() {
		let entries = this.entries
		let context = this.context
		let position = 0

		for (let i = 0; i < entries.length;) {
			let name = entries[i++] as string
			let handler = entries[i++] as EventHandler
			entries[position++] = name

			if (Array.isArray(entries[i])) {
				let listener = new PaintOnBinding<PaintElement<any>>(this.element, context, entries[i++] as EventModifiers.Names)
				listener.update(name, handler)
				entries[position++] = listener

				listener.afterConnectCallback()
			}
			else if (isPaintInput(name)) {
				let forward = (event: PaintElementEvent) => {
					if (this.connected && this.element.$scene) {
						handler.call(context, event)
					}
				}

				entries[position++] = forward
				this.element.on(name, forward, this)
			}
			else {
				let forward = (...args: any[]) => {
					if (this.connected) {
						handler.apply(context, args)
					}
				}

				entries[position++] = forward
				this.element.on(name, forward, this)
			}
		}

		entries.length = position
		this.context = null
	}

	/** Silence the group until its template returns, preserving registration order. */
	beforeDisconnectCallback() {
		if (this.connected) {
			this.connected = false
		}
	}

	/** Release all installed registrations, including detached and modified listeners. */
	dispose() {
		if (this.connected !== undefined) {
			this.connected = false
			for (let i = 0; i < this.entries.length; i += 2) {
				let name = this.entries[i] as string
				let listener = this.entries[i + 1] as PaintOnBinding | EventHandler

				if (listener instanceof PaintOnBinding) {
					listener.dispose()
				}
				else {
					removeListener(this.element, name, listener, this)
				}
			}
		}

		this.entries.length = 0
		this.context = null
	}
}
