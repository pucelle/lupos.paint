import type {EventFirer} from 'lupos'
import {GestureEvents} from 'ff-kit'
import type {PaintElement} from '../../core'
import {PaintTouchEvent} from '../../events'
import {Channel, channelsOf, CLEANUP, releaseEmpty} from '../../events/gesture-events'


/** Default listeners and listeners with custom thresholds share the same input route. */
type Receiver = PaintElement | Channel

/** Families are checked only when a new contact starts. */
const GROUPS = Object.keys(GestureEvents.GROUPS) as GestureEvents.Group[]


/** A single renderer owns the contact history and timers of its active receivers. */
export class GestureInput {

	/** Track contact origins until release so invalidation cancels an entire sequence. */
	private sessions = new Map<Receiver, Session>()

	/** Remember stopped gesture paths, including deferred hold callbacks. */
	private stopped = new WeakMap<PaintTouchEvent, Map<GestureEvents.EventType, PaintElement>>()

	/** Test scene ownership and visibility again before delayed delivery. */
	private valid: (target: PaintElement) => boolean

	constructor(valid: (target: PaintElement) => boolean) {
		this.valid = valid
	}

	/** Recognize from leaf to root, independently for each receiver and renderer. */
	feed(input: PaintTouchEvent, path: PaintElement[]) {
		for (let node of path) {
			this.receive(node, node, input)
			
			for (let channel of channelsOf(node) ?? []) {
				this.receive(node, channel, input)
			}

			if (input.propagationStopped) {
				break
			}
		}
	}

	/** Only observe families with active listeners, starting at a real touchstart. */
	private receive(node: PaintElement, receiver: Receiver, input: PaintTouchEvent) {
		let session = this.sessions.get(receiver)
		let options = receiver instanceof Channel ? receiver.options : undefined
		let id = input.touch.identifier

		if (input.type === 'touchstart') {
			if (!receiver.hasListeners() || options?.self && input.target !== node) {
				return
			}

			let emitter: EventFirer<any> = receiver

			for (let group of GROUPS) {
				if (!GestureEvents.GROUPS[group].some(name => emitter.hasListenerType(name))) {
					continue
				}

				session ??= this.create(node, receiver)

				if (!session.groups.has(group)) {
					session.groups.set(group, new GestureEvents.Recognizer(group, options ?? {}, (name, event, ...args) => {
						this.emit(node, receiver, name, event, args)
					}))
				}
			}

			session?.contacts.set(id, input.target)

			if (options?.prevent) {
				input.preventDefault()
			}

			if (options?.stop) {
				input.stopPropagation()
			}
		}

		if (!session?.contacts.has(id)) {
			return
		}

		if (input.type === 'touchend' || input.type === 'touchcancel') {
			session.contacts.delete(id)
		}

		for (let recognizer of session.groups.values()) {
			recognizer.feed(input.type, input, input.touch, input.originalEvent.timeStamp, input.changedTouches)
		}

		if (!session.contacts.size && !session.groups.has('double-tap')) {
			session.clear()
		}
	}

	/** Register a cleanup hook on the receiver for immediate removal during a gesture. */
	private create(node: PaintElement, receiver: Receiver) {
		let hooks = CLEANUP.get(receiver)
		if (!hooks) {
			CLEANUP.set(receiver, hooks = new Set())
		}

		let session: Session = {
			node,
			contacts: new Map(),
			groups: new Map(),
			clear: group => {
				if (group) {
					session.groups.get(group)?.reset()
					session.groups.delete(group)
					if (session.groups.size) {
						return
					}
				}
				for (let recognizer of session.groups.values()) {
					recognizer.reset()
				}
				session.groups.clear()
				hooks.delete(session.clear)
				if (this.sessions.get(receiver) === session) {
					this.sessions.delete(receiver)
				}
			},
		}

		hooks.add(session.clear)
		this.sessions.set(receiver, session)

		return session
	}

	/** Deliver a gesture with Paint coordinates and the original browser event. */
	private emit(node: PaintElement, receiver: Receiver, name: GestureEvents.EventType, input: PaintTouchEvent, args: unknown[]) {
		let stopped = this.stopped.get(input)?.get(name)
		if ((stopped && stopped !== node) || !this.valid(node) || !this.valid(input.target)) {
			return
		}

		let event = new PaintTouchEvent(input.renderer, input.originalEvent, name, input.target, input)
		event.$touch = input.touch
		event.$setCurrentTarget(node)
		let emitter: EventFirer<any> = receiver
		emitter.fire(name, event, ...args)

		if (event.propagationStopped) {
			let stops = this.stopped.get(input)
			if (!stops) {
				this.stopped.set(input, stops = new Map())
			}
			stops.set(name, node)
		}

		if (receiver instanceof Channel) {
			releaseEmpty(node, receiver)
		}
	}

	/** Cancel contacts which can no longer receive native input. */
	refresh() {
		for (let session of this.sessions.values()) {
			if (!this.valid(session.node) || [...session.contacts.values()].some(node => !this.valid(node))) {
				session.clear()
			}
		}
	}

	/** End all recognition before the view disconnects or defers a frame. */
	reset() {
		for (let session of this.sessions.values()) {
			session.clear()
		}
	}
}


/** All active gesture families on one receiver in this view. */
interface Session {
	node: PaintElement
	contacts: Map<number, PaintElement>
	groups: Map<GestureEvents.Group, GestureEvents.Recognizer<PaintTouchEvent>>
	clear(group?: GestureEvents.Group): void
}
