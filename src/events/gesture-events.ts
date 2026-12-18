import {GestureEvents, ObjectUtils} from 'ff-kit'
import {EventFirer} from 'lupos'
import type {PaintElement} from '../core'
import type {PaintTouchEvent} from './element-event'


/** Preserve the gesture-specific parameters after the logical touch event. */
export type PaintGestureEventMap = GestureEvents.EventsFor<PaintTouchEvent>


/** A configured listener must not change the thresholds of other listeners. */
export class Channel extends EventFirer<PaintGestureEventMap> {

	/** Immutable snapshot of the registration options. */
	readonly options: GestureEvents.Options

	constructor(options: GestureEvents.Options) {
		super()
		this.options = {...options}
	}
}


/** Default subscriptions live on the element's EventFirer. */
const CHANNELS = new WeakMap<PaintElement, Set<Channel>>()


/** Gesture registrations on logical elements, independent of renderer backends. */
export namespace PaintGestureEvents {

	/** Gesture listener signatures and the options shared with HTML. */
	export type Events = PaintGestureEventMap
	export type EventType = GestureEvents.EventType
	export type Options = GestureEvents.Options
	export const hasType = GestureEvents.hasType

	/** Bind with optional per-registration gesture thresholds. */
	export function on<K extends EventType>(element: PaintElement, type: K, handler: Events[K], scope?: unknown, options?: Options) {
		channel(element, options).on(type, handler, scope)
	}


	/** Consume the first recognition across all renderers of this element. */
	export function once<K extends EventType>(element: PaintElement, type: K, handler: Events[K], scope?: unknown, options?: Options) {
		channel(element, options).once(type, handler, scope)
	}


	/** Reuse a channel only if the recognition and propagation settings agree. */
	function channel(element: PaintElement, options?: Options): EventFirer<Events> {
		if (!options || Object.keys(options).length === 0) {
			return element as EventFirer<any>
		}

		let channels = CHANNELS.get(element)
		if (!channels) {
			CHANNELS.set(element, channels = new Set())
		}

		for (let channel of channels) {
			if (ObjectUtils.deepEqual(channel.options, options, 1)) {
				return channel
			}
		}

		let result = new Channel(options)
		channels.add(result)
		return result
	}


	/** Release the matching callback without needing the original options. */
	export function off<K extends EventType>(element: PaintElement, type: K, handler: Events[K], scope?: unknown) {
		element.off(type, handler, scope)
		releaseGroup(element, type)

		for (let channel of CHANNELS.get(element) ?? []) {
			channel.off(type, handler, scope)
			releaseGroup(channel, type)
			releaseEmpty(element, channel)
		}
	}
}


/** Cancel pending recognition before an obsolete registration can reach a replacement. */
function releaseGroup(emitter: EventFirer<any>, type: GestureEvents.EventType) {
	let group = GestureEvents.groupOf(type)
	if (!GestureEvents.GROUPS[group].some(name => emitter.hasListenerType(name))) {
		cancel(emitter, group)
	}
}


/** Remove unused channels after explicit removal or a once handler. */
export function releaseEmpty(element: PaintElement, channel: Channel) {
	if (!channel.hasListeners()) {
		CHANNELS.get(element)?.delete(channel)
		cancel(channel)
	}
}


/** @internal Configured receivers for the same logical element. */
export function channelsOf(element: PaintElement) {
	return CHANNELS.get(element)
}


/** A registered receiver may have pending contacts in several views. */
export const CLEANUP = new WeakMap<object, Set<(group?: GestureEvents.Group) => void>>()


/** Forget pending timers before a retained element can be reconnected. */
function cancel(receiver: object, group?: GestureEvents.Group) {
	for (let clear of CLEANUP.get(receiver) ?? []) {
		clear(group)
	}
}


/** @internal Physical detachment also drops programmatic registrations. */
export function disconnect(element: PaintElement) {
	cancel(element)
	
	for (let channel of CHANNELS.get(element) ?? []) {
		cancel(channel)
	}

	CHANNELS.delete(element)
}
