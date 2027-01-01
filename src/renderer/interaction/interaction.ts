import {Point} from 'ff-kit'
import {DOMEvents} from 'lupos'
import type {PaintElement} from '../../core'
import {
	PaintEventPosition, PaintInteractEvents, PaintMouseEvent, PaintPointerEvent, PaintTouchEvent, PaintWheelEvent,
} from '../../events'
import type {PaintViewRenderer} from '../view-renderer'
import {ancestors, dispatch, eligible} from './dispatch'
import {GestureInput} from './gesture-input'
import {changeHover, commonTarget} from './hover'


/** Native events delegated to the renderer's host element. */
const INPUTS = [
	'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerover', 'pointerout', 'lostpointercapture',
	'mousedown', 'mousemove', 'mouseup', 'mouseover', 'mouseout', 'click', 'dblclick', 'contextmenu', 'wheel',
	'touchstart', 'touchmove', 'touchend', 'touchcancel',
] as const


/** Last physical position, retained while hovering or capturing. */
interface Sample {
	input: MouseEvent
	position: PaintEventPosition
	path: PaintElement[]
}


/** Per-view delegation and contact state. No native handles are stored on paint nodes. */
export class PaintInteraction {

	/** Native surface owning this connection. */
	private view: PaintViewRenderer

	/** The function that removes the view's native and delegated input listeners. */
	private releaseInputs: () => void

	/** Mouse compatibility events use an independent key. */
	private samples = new Map<number | string, Sample>()

	/** Logical pointer captures by active native pointer. */
	private captures = new Map<number, PaintElement>()

	/** Gesture history belongs only to this renderer. */
	private gestures = new GestureInput(node => this.view.$readyForInput && this.valid(node))

	/** Initial target for each changed touch. */
	private touches = new Map<number, PaintElement>()

	/** Down path until release and resolved activation target until native click. */
	private presses = new Map<number | string, PaintElement[]>()
	private clicks = new Map<number | string, PaintElement | null>()

	/** Restore the host's authored cursor on exit. */
	private cursor: string

	constructor(view: PaintViewRenderer) {
		this.view = view
		this.cursor = view.el.style.cursor

		let handlers: DOMEvents.DOMEventHandlers = {}
		for (let type of INPUTS) {
			handlers[type] = this.receive
		}

		this.releaseInputs = DOMEvents.onMany(view.el, handlers, this, {passive: false})
	}

	/** Stop listening before releasing native capture. */
	disconnect() {
		this.releaseInputs()
		this.reset()
	}

	/** Forget contacts when a host disappears or its frame is deferred. */
	reset(deferred = false) {
		for (let id of [...this.captures.keys()]) {
			this.release(id, false)
		}
		if (deferred) {
			for (let [id, sample] of this.samples) {
				if ((sample.input as PointerEvent).pointerType === 'touch') {
					this.samples.delete(id)
				}
			}
		}
		else {
			this.samples.clear()
		}

		this.gestures.reset()
		this.touches.clear()
		this.presses.clear()
		this.clicks.clear()
		if (this.view.el.localName === 'canvas') {
			this.view.el.style.cursor = this.cursor
		}
	}

	/** Recheck a stationary pointer after presentation, without scheduling a draw. */
	refresh() {
		this.gestures.refresh()

		for (let [id, target] of this.captures) {
			if (!this.valid(target)) {
				this.release(id, false)
			}
		}

		for (let [id, target] of this.touches) {
			if (!this.valid(target)) {
				this.touches.delete(id)
			}
		}

		if (!this.samples.size) {
			return
		}

		for (let [id, sample] of [...this.samples]) {
			if (typeof id !== 'number' || !this.captures.has(id)) {
				this.retest(id, sample)
			}
		}
	}

	/** Only live targets on the originating scene may keep a contact. */
	private valid(node: PaintElement): boolean {
		return node.scene === this.view.scene && eligible(node)
	}

	/** Resolve the physical target after motion of the artwork or release of capture. */
	private retest(id: number | string, sample: Sample) {
		let position = this.position(sample.input)
		let target = position && this.view.$targetAt(position.viewPoint, position.scenePoint)
		this.hover(id, sample.input, position ?? sample.position, target)
	}

	/** Map a client position through the current logical viewport. */
	private position(input: MouseEvent | Touch): PaintEventPosition | null {
		let clientPoint = new Point(input.clientX, input.clientY)
		let viewPoint = this.view.clientToView(clientPoint)
		if (!viewPoint || !this.view.viewport.transform.getDeterminant()) {
			return null
		}

		return {clientPoint, viewPoint, scenePoint: this.view.viewport.viewToScene(viewPoint)}
	}

	/** One handler shared by all root registrations. */
	private receive(original: Event) {
		if (!this.view.$readyForInput) {
			if (original.type === 'pointerout' || original.type === 'mouseout') {
				this.samples.delete(original.type === 'mouseout' ? 'mouse' : (original as PointerEvent).pointerId)
			}
			return
		}

		if (original.type.startsWith('touch')) {
			this.touch(original as TouchEvent)
			return
		}

		this.mouse(original as PointerEvent)
	}

	/** Route pointer input and browser compatibility mouse events independently. */
	private mouse(input: PointerEvent) {
		let type = input.type as keyof PaintInteractEvents
		let pointer = type.startsWith('pointer')
		let id = pointer ? input.pointerId : 'mouse'
		if (type === 'lostpointercapture') {
			if (this.captures.has(input.pointerId) && !this.view.el.hasPointerCapture(input.pointerId)) {
				this.release(input.pointerId)
			}
			return
		}

		let position = this.position(input)
		if (!position) {
			return
		}

		let captured = pointer && this.captures.get(input.pointerId)
		let out = type.endsWith('out')
		let native = out ? input.relatedTarget : input.target
		let target = captured || this.view.$resolveEventTarget(native, position.viewPoint, position.scenePoint)
		let path: PaintElement[] | undefined

		if (out && !target && !captured) {
			this.presses.delete(id)
		}

		if (out || type.endsWith('over') || type.endsWith('move')) {
			path = this.hover(id, input, position, target)
			if (!type.endsWith('move')) {
				return
			}
		}

		if (type.endsWith('down') || type.endsWith('up') || type === 'pointercancel') {
			if (pointer) {
				this.samples.set(id, {input, position, path: this.samples.get(id)?.path ?? []})
			}
			path = ancestors(target)
			this.trackPress(id, type, path)
		}

		if (type === 'click' && target) {
			let key = this.clicks.has(input.pointerId) ? input.pointerId : 'mouse'
			if (this.clicks.has(key)) {
				target = this.clicks.get(key) ?? null
			}
			this.clicks.delete(key)
			this.clicks.delete('mouse')
		}

		try {
			if (target && this.valid(target)) {
				let event = pointer
					? new PaintPointerEvent(this.view, input, type, target, position)
					: type === 'wheel'
						? new PaintWheelEvent(this.view, input as unknown as WheelEvent, type, target, position)
						: new PaintMouseEvent(this.view, input, type, target, position)

				dispatch(event, path)
			}
		}
		finally {
			if (type === 'pointercancel' || type === 'pointerup') {
				let end = type === 'pointercancel' || input.pointerType === 'touch'
				this.release(input.pointerId, !end)
				if (end) {
					this.hover(id, input, position, null)
				}
			}
		}
	}

	/** A drag consumes activation while leaving ordinary presses intact. */
	suppressClick(id: number) {
		// Destination tools may consume the native down before normal press tracking.
		this.presses.set(id, [])
	}

	/** Prevent a release on another painted leaf from activating it. */
	private trackPress(id: number | string, type: string, path: PaintElement[]) {
		if (type.endsWith('down')) {
			this.clicks.delete(id)
			this.presses.set(id, path)
		}
		else {
			let down = this.presses.get(id)
			this.presses.delete(id)

			if (down) {
				let click = type === 'pointercancel' ? null : commonTarget(down, path)
				this.clicks.set(id, click ?? null)

				// Native activation follows release in this turn. Drop canceled contacts as well.
				setTimeout(() => this.clicks.delete(id), 0)
			}
		}
	}

	/** Preserve the initial logical target independently for every changed contact. */
	private touch(input: TouchEvent) {
		let type = input.type as keyof PaintInteractEvents
		let touches = input.changedTouches

		for (let i = 0; i < touches.length; i++) {
			let touch = touches[i]
			let position = this.position(touch)
			
			if (!position) {
				continue
			}

			let id = touch.identifier
			if (type === 'touchstart') {
				let target = this.view.$resolveEventTarget(touch.target, position.viewPoint, position.scenePoint)
				if (target) {
					this.touches.set(id, target)
				}
			}

			let target = this.touches.get(id)
			if (type === 'touchend' || type === 'touchcancel') {
				this.touches.delete(id)
			}
			if (target && this.valid(target)) {
				let event = new PaintTouchEvent(this.view, input, type, target, position)
				event.$touch = touch
				
				let path = ancestors(target)
				this.gestures.feed(event, path)
				dispatch(event, path)
			}
		}
	}

	/** Compare logical targets even if a native descendant changed. */
	private hover(
		id: number | string,
		input: MouseEvent,
		position: PaintEventPosition,
		target: PaintElement | null
	): PaintElement[] | undefined {
		let previous = this.samples.get(id)?.path ?? []
		let path = ancestors(target)
		if (target) {
			this.samples.set(id, {input, position, path})
		}
		else {
			this.samples.delete(id)
		}

		if (this.view.el.localName === 'canvas' && (id === 'mouse' || (input as PointerEvent).pointerType !== 'touch')) {
			this.view.el.style.cursor = path.find(node => node.cursor !== 'auto')?.cursor ?? this.cursor
		}

		return changeHover(this.view, input, position, previous, path)
	}

	/** Capture subsequent input on behalf of the receiving paint element. */
	capture(id: number, target: PaintElement) {
		let sample = this.samples.get(id)

		if (!sample || !this.view.$readyForInput || !this.valid(target)) {
			throw new Error('Pointer capture requires an active pointer and a connected target.')
		}

		if (this.captures.get(id) === target) {
			return
		}

		this.view.el.setPointerCapture(id)
		this.release(id, false, true)
		this.captures.set(id, target)
		dispatch(new PaintPointerEvent(this.view, sample.input as PointerEvent, 'gotpointercapture', target, sample.position))
	}

	/** Current logical receiver, independent of other views. */
	getCapture(id: number): PaintElement | null {
		return this.captures.get(id) ?? null
	}

	/** Clear ownership before notifying listeners or processing native capture loss. */
	release(id: number, refresh = true, replacing = false) {
		let target = this.captures.get(id)
		let sample = this.samples.get(id)
		if (!target || !sample) {
			return
		}

		this.captures.delete(id)

		if (!replacing && this.view.el.hasPointerCapture(id)) {
			this.view.el.releasePointerCapture(id)
		}

		let event = new PaintPointerEvent(this.view, sample.input as PointerEvent, 'lostpointercapture', target, sample.position)
		
		this.view.fire('lostpointercapture', event)
		dispatch(event)

		if (refresh && !this.captures.has(id)) {
			this.retest(id, sample)
		}
	}
}
