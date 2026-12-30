import {GestureEvents, ObjectUtils, WeakSetMap} from 'ff-kit'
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
const CHANNELS = new WeakSetMap<PaintElement, Channel>()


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

		for (let channel of channelsOf(element)) {
			if (ObjectUtils.deepEqual(channel.options, options, 1)) {
				return channel
			}
		}

		let result = new Channel(options)
		CHANNELS.add(element, result)
		return result
	}


	/** Release the matching callback without needing the original options. */
	export function off<K extends EventType>(element: PaintElement, type: K, handler: Events[K], scope?: unknown) {
		let group = GestureEvents.groupOf(type)
		element.off(type, handler, scope)
		releaseGroup(element, group)

		for (let channel of channelsOf(element)) {
			channel.off(type, handler, scope)

			if (channel.hasListeners()) {
				releaseGroup(channel, group)
			}
			else {
				releaseChannel(element, channel)
			}
		}
	}
}


/** Cancel pending recognition before an obsolete registration can reach a replacement. */
function releaseGroup(emitter: EventFirer<any>, group: GestureEvents.Group) {
	if (!listensToGroup(emitter, group)) {
		cancel(emitter, group)
	}
}


/** Returns whether the element has a listener for any gesture in the group. */
export function listensToGroup(emitter: EventFirer<any>, group: GestureEvents.Group): boolean {
	for (let name of GestureEvents.GROUPS[group]) {
		if (emitter.hasListenerType(name)) {
			return true
		}
	}
	
	return false
}


/** Releases a gesture channel and cancels its pending recognizers. */
export function releaseChannel(element: PaintElement, channel: Channel) {
	CHANNELS.delete(element, channel)
	cancel(channel)
}


/** The empty channel list for elements that use only default gesture listeners. */
const NO_CHANNELS: readonly Channel[] = []


/** @internal Configured receivers for the same logical element. */
export function channelsOf(element: PaintElement): Set<Channel> | readonly Channel[] {
	return CHANNELS.get(element) ?? NO_CHANNELS
}


/** A registered receiver may have pending contacts in several views. */
export const CLEANUP = new WeakSetMap<object, (group?: GestureEvents.Group) => void>()


/** Forget pending timers before a retained element can be reconnected. */
function cancel(receiver: object, group?: GestureEvents.Group) {
	CLEANUP.get(receiver)?.forEach(clear => clear(group))
}


/**
 * Cancels active contacts when the element detaches and keeps its gesture registrations.
 * @internal
 */
export function disconnect(element: PaintElement) {
	cancel(element)

	CHANNELS.get(element)?.forEach(channel => cancel(channel))
}
