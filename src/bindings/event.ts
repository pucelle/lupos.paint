import {GestureEvents, ObjectUtils} from 'ff-kit'
import {PaintGestureEvents} from '../events'
import {EventModifiers, PartCallbackParameterMask, type EventHandler, type EventKeys, type Part} from 'lupos'
import type {PaintElement, PaintElementEvents} from '../core/nodes/element'
import type {PaintInteractEvents, PaintMouseEvent} from '../events'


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

	/** Whether the binding handles only the first matching event, even across remounts. */
	once?: boolean
}


/** Gesture names accept recognition thresholds in addition to once. */
type OptionsFor<K> = PaintEventOptions & (K extends GestureEvents.EventType ? GestureEvents.Options : {})


/** The empty list used when the binding has no fixed modifiers. */
const NO_MODIFIERS: readonly string[] = []


/** The default settings used to treat omitted and empty gesture options alike. */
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

	/** The input filters for this registration. A lone `once` modifier accepts any payload. */
	private filters?: EventModifiers.Prepared

	/** Apply once after all filters, including self, have matched. */
	private once = false

	/**
	 * Whether a `once` handler has fired.
	 * Only a change to the event configuration resets this flag.
	 */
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

		// Omitting `once` creates a copy of the gesture settings that the registration can retain.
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

		// Compiled modifiers are immutable.
		// Copy dynamic modifiers so later edits cannot change this registration.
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

	/**
	 * Called after connection.
	 * Restores a released listener unless its `once` handler has fired.
	 */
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
	private forward(...args: unknown[]): unknown {
		if (!this.connected || this.consumed || !this.handler) {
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


/** Removes a listener and cancels pending recognition when the gesture has no listeners left. */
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


/** Represents an event name, handler, or modifier list in a listener group. */
type EventEntry = string | EventHandler | EventModifiers.Names


/** Represents a group of explicitly managed Paint listeners. Compiled methods register directly. */
export class PaintEvents implements Part {

	/** The bindings in registration order, including listeners with modifiers. */
	private bindings: PaintEventBinding[] = []

	constructor(element: PaintElement<any>, context: unknown, entries: EventEntry[]) {
		for (let i = 0; i < entries.length;) {
			let name = entries[i++] as string
			let handler = entries[i++] as EventHandler
			let modifiers = Array.isArray(entries[i]) ? entries[i++] as EventModifiers.Names : undefined
			let binding = new PaintEventBinding(element, name, context, modifiers)
			
			binding.handler = handler
			this.bindings.push(binding)
		}
	}

	/** Called after connection. Activates the group's listeners in registration order. */
	afterConnectCallback() {
		for (let binding of this.bindings) {
			binding.afterConnectCallback()
		}
	}

	/** Called before disconnection. Suspends the group and preserves listener order. */
	beforeDisconnectCallback() {
		for (let binding of this.bindings) {
			binding.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
		}
	}

	/** Removes the group's registrations and releases its bindings. */
	dispose() {
		for (let binding of this.bindings) {
			binding.dispose()
		}
		this.bindings.length = 0
	}
}
