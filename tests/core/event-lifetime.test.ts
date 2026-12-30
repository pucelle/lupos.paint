import './setup'
import {type Disposable, type Part, PartPositionType, EventModifiers, PartCallbackParameterMask} from 'lupos'
import {GestureInput} from '../../out/renderer/interaction/gesture-input.js'
import {channelsOf, CLEANUP} from '../../out/events/gesture-events.js'
import {expect, test, vi} from 'vitest'
import {
	PaintEvents, PaintEventBinding, PaintGestureEvents, PaintOnBinding, PaintPartDelegator,
	PaintTemplateMaker, PaintScene, Rect, PaintMouseEvent, type PaintPointerEvent, PaintTouchEvent,
} from 'lupos.paint'


test('static methods and replaceable callbacks share filters but consume once independently', () => {
	let scene = new PaintScene()
	let a = new Rect()
	let b = new Rect()
	let names = EventModifiers.prepareStatic('left', 'once')
	let first = vi.fn()
	let second = vi.fn()
	let group = new PaintEvents(a, {}, ['click', first, names])
	let binding = new PaintEventBinding(b, 'click', {}, names)
	binding.handler = second
	scene.mount(a)
	scene.mount(b)
	expect(a.hasListeners()).toBe(false)
	expect(b.hasListeners()).toBe(false)

	group.afterConnectCallback()
	binding.afterConnectCallback()

	for (let rect of [a, b]) {
		for (let button of [2, 0, 0]) {
			let event = new PaintMouseEvent({scene} as any, {button} as MouseEvent, 'click', rect, {} as any)
			rect.fire('click', event)
		}
	}

	expect(first).toHaveBeenCalledOnce()
	expect(second).toHaveBeenCalledOnce()
	expect(names.prepared?.once).toBe(true)
	group.dispose()
	binding.dispose()
	scene.dispose()
})


test('prepared once can consume an event with no input payload', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let handler = vi.fn()
	let names = EventModifiers.prepareStatic('once')
	let part = new PaintEvents(rect, {}, ['transition-enter-ended', handler, names])

	scene.mount(rect)
	part.afterConnectCallback()
	rect.fire('transition-enter-ended')
	rect.fire('transition-enter-ended')
	expect(handler).toHaveBeenCalledOnce()
	part.dispose()
	scene.dispose()
})


/** Creates a template that manages standalone listener bindings as parts. */
function listenerHost(rect: Rect, listeners: (Part & Disposable)[]) {
	let template = new PaintTemplateMaker(() => ({
		roots: [rect],
		parts: listeners.flatMap(listener => [listener, PartPositionType.Normal]),
	})).make(null)

	return {

		/** Mounts the template in a scene, disconnecting its previous owner first. */
		mount(scene: PaintScene) {
			if (rect.attached) {
				this.remove()
			}
			scene.mount(rect)
			template.afterConnectCallback(0)
		},

		/** Detaches the node while retaining its input registrations. */
		remove() {
			template.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
			rect.remove()
		},
	}
}


test('static input follows the element across scenes and is released on disposal', () => {
	let a = new PaintScene()
	let b = new PaintScene()
	let rect = new Rect()
	let template = vi.fn()
	let manual = vi.fn()
	let event = {} as PaintMouseEvent
	let part = new PaintEvents(rect, {}, ['click', template])

	let host = listenerHost(rect, [part])
	rect.on('click', manual)
	rect.fire('click', event)
	host.mount(a)
	rect.fire('click', event)
	host.mount(b)
	rect.fire('click', event)
	host.remove()
	rect.fire('click', event)
	expect(template).toHaveBeenCalledTimes(2)
	expect(manual).toHaveBeenCalledTimes(4)

	host.mount(a)
	rect.fire('click', event)
	part.dispose()
	rect.fire('click', event)
	expect(template).toHaveBeenCalledTimes(3)
	expect(manual).toHaveBeenCalledTimes(6)
	rect.off('click', manual)
	expect(rect.hasListeners()).toBe(false)
	a.dispose()
	b.dispose()
})


test('explicitly disconnected standalone listeners are silent before attachment and between mounts', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let handler = vi.fn()
	let part = new PaintEvents(rect, {}, ['transition-enter-ended', handler])
	let host = listenerHost(rect, [part])

	rect.fire('transition-enter-ended')
	expect(handler).not.toHaveBeenCalled()
	host.mount(scene)
	rect.fire('transition-enter-ended')
	host.remove()
	rect.fire('transition-enter-ended')
	expect(handler).toHaveBeenCalledOnce()

	host.mount(scene)
	rect.fire('transition-enter-ended')
	expect(handler).toHaveBeenCalledTimes(2)
	part.dispose()
	scene.dispose()
})


test('disposing a detached template releases its custom listeners before element reuse', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let handler = vi.fn()
	let group = new PaintEvents(rect, {}, ['transition-enter-ended', handler])
	let dynamic = new PaintOnBinding(rect, {})
	dynamic.update('transition-leave-ended', handler)
	let template = new PaintTemplateMaker(() => ({
		roots: [rect],
		parts: [group, PartPositionType.Normal, dynamic, PartPositionType.Normal],
	})).make(null)

	scene.mount(rect)
	template.afterConnectCallback(0)
	template.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
	rect.remove()
	expect(rect.hasListenerType('transition-enter-ended')).toBe(true)
	expect(rect.hasListenerType('transition-leave-ended')).toBe(true)
	rect.fire('transition-leave-ended')
	expect(handler).not.toHaveBeenCalled()

	template.dispose()
	expect(rect.hasListeners()).toBe(false)
	scene.mount(rect)
	rect.fire('transition-enter-ended')
	rect.fire('transition-leave-ended')
	expect(handler).not.toHaveBeenCalled()
	scene.dispose()
})


test('imperative registrations keep their order and lifetime across remounts', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let calls: string[] = []
	let event = {} as PaintMouseEvent
	let dispose = rect.onMany({click: () => calls.push('first')})
	let part = new PaintEvents(rect, {}, ['click', () => calls.push('template')])

	let host = listenerHost(rect, [part])
	host.mount(scene)
	rect.once('click', () => calls.push('once'))
	host.remove()
	host.mount(scene)
	rect.fire('click', event)
	expect(calls.splice(0)).toEqual(['first', 'template', 'once'])

	host.remove()
	dispose()
	host.mount(scene)
	rect.fire('click', event)
	expect(calls).toEqual(['template'])

	part.dispose()
	expect(rect.hasListeners()).toBe(false)
	scene.dispose()
})


test('configured gestures cancel active work but keep their registration until removed', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let handler = vi.fn()
	scene.mount(rect)
	PaintGestureEvents.on(rect, 'hold:start', handler, null, {becomeHoldAfterDuration: 300})
	let [channel] = channelsOf(rect)
	let clear = vi.fn()
	CLEANUP.add(channel, clear)

	rect.remove()
	scene.mount(rect)
	expect(clear).toHaveBeenCalledOnce()
	CLEANUP.delete(channel, clear)
	expect([...channelsOf(rect)]).toEqual([channel])
	expect(channel.hasListener('hold:start', handler)).toBe(true)

	PaintGestureEvents.off(rect, 'hold:start', handler)
	expect([...channelsOf(rect)]).toHaveLength(0)
	scene.dispose()
})


test('pending once inputs keep their position and consumed inputs stay removed on remount', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let calls: string[] = []
	let event = {} as PaintMouseEvent
	let part = new PaintEvents(rect, {}, [
		'click', () => calls.push('once'), ['once'],
		'click', () => calls.push('stable'),
	])
	let install = vi.spyOn(rect, 'on')
	let callback = new PaintEventBinding(rect, 'click', {})
	callback.handler = () => calls.push('callback')
	let host = listenerHost(rect, [part, callback])

	host.mount(scene)
	host.remove()
	rect.fire('click', event)
	host.mount(scene)
	rect.fire('click', event)
	expect(calls.splice(0)).toEqual(['once', 'stable', 'callback'])

	host.remove()
	host.mount(scene)
	rect.fire('click', event)
	expect(calls).toEqual(['stable', 'callback'])
	expect(install).toHaveBeenCalledTimes(3)

	part.dispose()
	callback.dispose()
	scene.dispose()
})


test('dynamic input retains its position before static input and releases it when disabled', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let event = {} as PaintMouseEvent
	let calls: string[] = []
	let dynamic = new PaintPartDelegator(PaintOnBinding, rect, {})
	dynamic.update(true, 'click', () => calls.push('dynamic'))
	let group = new PaintEvents(rect, {}, ['click', () => calls.push('static')])
	let host = listenerHost(rect, [dynamic, group])

	host.mount(scene)
	rect.fire('click', event)
	host.remove()
	rect.fire('click', event)
	host.mount(scene)
	rect.fire('click', event)
	expect(calls).toEqual(['dynamic', 'static', 'dynamic', 'static'])

	host.remove()
	dynamic.update(false)
	group.dispose()
	expect(rect.hasListeners()).toBe(false)
	dynamic.dispose()
	scene.dispose()
})


test('disposal releases connected and retained inputs without repeating disconnection', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let part = new PaintPartDelegator(PaintOnBinding, rect, {})
	let disconnect = vi.spyOn(PaintOnBinding.prototype, 'beforeDisconnectCallback')

	try {
		scene.mount(rect)
		part.update(true, 'click', vi.fn())
		expect(rect.hasListeners()).toBe(false)
		part.afterConnectCallback(0)
		expect(rect.hasListeners()).toBe(true)
		part.update(false)
		expect(disconnect).not.toHaveBeenCalled()
		expect(rect.hasListeners()).toBe(false)

		part.update(true, 'click', vi.fn())
		part.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
		rect.remove()
		expect(rect.hasListeners()).toBe(true)
		expect(disconnect).toHaveBeenCalledOnce()
		part.dispose()
		expect(rect.hasListeners()).toBe(false)
		expect(disconnect).toHaveBeenCalledOnce()
	}
	finally {
		disconnect.mockRestore()
		part.dispose()
		scene.dispose()
	}
})


test('dynamic once survives callback changes and rearms on a new event configuration', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let event = {} as PaintMouseEvent
	let first = vi.fn()
	let next = vi.fn()
	let part = new PaintPartDelegator(PaintOnBinding, rect, {}, ['once'])
	part.update(true, 'click', first)
	let host = listenerHost(rect, [part])
	host.mount(scene)
	rect.fire('click', event)
	expect(first).toHaveBeenCalledOnce()

	host.remove()
	part.update(true, 'click', next)
	host.mount(scene)
	rect.fire('click', event)
	expect(next).not.toHaveBeenCalled()
	expect(rect.hasListeners()).toBe(false)

	part.update(true, 'mousedown', next)
	rect.fire('mousedown', event)
	rect.fire('mousedown', event)
	expect(next).toHaveBeenCalledOnce()

	part.update(false)
	part.update(true, 'mousedown', next)
	rect.fire('mousedown', event)
	expect(next).toHaveBeenCalledTimes(2)
	part.dispose()
	scene.dispose()
})


test('dynamic modifiers compare by value and observe edits in place', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let part = new PaintOnBinding(rect, {}, ['self'])
	let register = vi.spyOn(rect, 'on')
	let buttons: ('left' | 'right')[] = ['left']
	let next = vi.fn()

	scene.mount(rect)
	part.update('click', vi.fn(), undefined, buttons)
	part.afterConnectCallback()
	part.update('click', next, undefined, ['left'])
	expect(register).toHaveBeenCalledOnce()

	buttons[0] = 'right'
	part.update('click', next, undefined, buttons)
	expect(register).toHaveBeenCalledTimes(2)
	for (let button of [0, 2]) {
		let event = new PaintMouseEvent({scene} as any, {button} as MouseEvent, 'click', rect, {} as any)
		rect.fire('click', event)
	}
	expect(next).toHaveBeenCalledOnce()
	expect(next.mock.calls[0][0].button).toBe(2)
	part.dispose()
	scene.dispose()
})


test.each([true, false])('gesture thresholds are snapshotted across in-place edits (once option present: %s)', withOnce => {
	let rect = new Rect()
	let part = new PaintOnBinding(rect, {})
	let register = vi.spyOn(PaintGestureEvents, 'on')
	let options = withOnce
		? {becomeHoldAfterDuration: 300, once: true}
		: {becomeHoldAfterDuration: 300}

	try {
		part.update('hold:start', vi.fn(), options)
		part.afterConnectCallback()
		part.update('hold:start', vi.fn(), options)
		expect(register).toHaveBeenCalledOnce()

		expect(register.mock.calls[0][4]).not.toBe(options)
		expect('once' in options).toBe(withOnce)

		options.becomeHoldAfterDuration = 450
		part.update('hold:start', vi.fn(), options)
		expect(register).toHaveBeenCalledTimes(2)
		expect(register.mock.calls.map(call => call[4])).toEqual([
			{becomeHoldAfterDuration: 300},
			{becomeHoldAfterDuration: 450},
		])
	}
	finally {
		part.dispose()
		register.mockRestore()
	}
})


test('an explicitly disconnected input is installed once and observes updates', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let register = vi.spyOn(rect, 'on')
	let part = new PaintEventBinding(rect, 'pointermove', {})
	let initial = vi.fn()
	let updated = vi.fn()
	let event = {} as PaintPointerEvent

	part.handler = initial
	let host = listenerHost(rect, [part])
	host.mount(scene)
	rect.fire('pointermove', event)
	host.remove()
	part.handler = updated
	rect.fire('pointermove', event)
	host.mount(scene)
	rect.fire('pointermove', event)
	expect(register).toHaveBeenCalledOnce()
	expect(initial).toHaveBeenCalledOnce()
	expect(updated).toHaveBeenCalledOnce()

	part.dispose()
	rect.fire('pointermove', event)
	expect(updated).toHaveBeenCalledOnce()
	scene.dispose()
})


test('a retained group keeps its input registrations across repeated mounts', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let handler = vi.fn()
	let part = new PaintEvents(rect, {}, ['click', handler, 'mousemove', handler])
	let register = vi.spyOn(rect, 'on')
	let unregister = vi.spyOn(rect, 'off')
	let event = {} as PaintMouseEvent

	let host = listenerHost(rect, [part])
	for (let i = 0; i < 3; i++) {
		host.mount(scene)
		rect.fire('click', event)
		host.remove()
		rect.fire('mousemove', event)
	}
	expect(handler).toHaveBeenCalledTimes(3)
	expect(register).toHaveBeenCalledTimes(2)
	expect(unregister).not.toHaveBeenCalled()

	part.dispose()
	expect(rect.hasListeners()).toBe(false)
	scene.dispose()
})


test('mixed groups keep inputs and gestures in order across mounts', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let calls: string[] = []
	let event = {} as PaintMouseEvent
	let part = new PaintEvents(rect, {}, [
		'click', () => calls.push('first'),
		'transition-enter-ended', () => calls.push('start'),
		'click', () => calls.push('once'), ['once'],
		'tap', () => calls.push('tap'),
		'transition-enter-ended', () => calls.push('middle'), ['once'],
		'click', () => calls.push('last'),
		'transition-enter-ended', () => calls.push('end'),
	])
	let register = vi.spyOn(rect, 'on')

	let host = listenerHost(rect, [part])
	host.mount(scene)
	host.remove()
	expect(rect.hasListenerType('click')).toBe(true)
	expect(rect.hasListenerType('tap')).toBe(true)
	rect.fire('tap', {} as PaintTouchEvent)
	expect(rect.hasListenerType('transition-enter-ended')).toBe(true)
	rect.fire('transition-enter-ended')
	rect.fire('click', event)
	expect(calls).toEqual([])

	host.mount(scene)
	rect.fire('click', event)
	rect.fire('transition-enter-ended')
	rect.fire('tap', {} as PaintTouchEvent)
	expect(calls.splice(0)).toEqual(['first', 'once', 'last', 'start', 'middle', 'end', 'tap'])

	host.remove()
	host.mount(scene)
	rect.fire('click', event)
	rect.fire('transition-enter-ended')
	expect(calls).toEqual(['first', 'last', 'start', 'end'])
	expect(register).toHaveBeenCalledTimes(7)

	host.remove()
	part.dispose()
	expect(rect.hasListeners()).toBe(false)
	scene.dispose()
})


test('a retained modifier handler survives cached moves and is skipped after disposal during dispatch', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let calls: string[] = []
	let event = new PaintMouseEvent({scene} as any, {button: 0} as MouseEvent, 'click', rect, {} as any)
	let first = new PaintEvents(rect, {}, ['click', () => {
		calls.push('first')
		if (calls.length > 2) {
			second.dispose()
		}
	}])
	let second = new PaintEvents(rect, {}, ['click', () => calls.push('second'), ['left']])
	let install = vi.spyOn(rect, 'on')

	let host = listenerHost(rect, [first, second])
	host.mount(scene)
	rect.fire('click', event)
	host.remove()
	host.mount(scene)
	rect.fire('click', event)

	expect(calls).toEqual(['first', 'second', 'first'])
	expect(install).toHaveBeenCalledTimes(2)
	first.dispose()
	scene.dispose()
})


test('a retained gesture ignores detached dispatch and forwards every argument once', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let handler = vi.fn()
	let part = new PaintEvents(rect, {}, ['slide', handler, ['once']])
	let host = listenerHost(rect, [part])
	let event = {} as PaintTouchEvent
	let start = {x: 1, y: 2}

	host.mount(scene)
	host.remove()
	expect(rect.hasListenerType('slide')).toBe(true)
	rect.fire('slide', event, 'left', start)
	expect(handler).not.toHaveBeenCalled()

	host.mount(scene)
	rect.fire('slide', event, 'left', start)
	rect.fire('slide', event, 'left', start)
	expect(handler).toHaveBeenCalledExactlyOnceWith(event, 'left', start)
	part.dispose()
	scene.dispose()
})


test('replacing the last grouped tap handler cancels the original contact', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let input = new GestureInput(node => node.scene === scene)
	let handler = vi.fn()
	let part = new PaintEvents(rect, {}, ['tap', handler])
	scene.mount(rect)
	part.afterConnectCallback()

	/** Sends a single contact through the renderer's gesture recognizer. */
	function feed(type: 'touchstart' | 'touchend', timeStamp: number) {
		let touch = {identifier: 0, clientX: 1, clientY: 1} as Touch
		let original = {timeStamp, changedTouches: [touch]} as unknown as TouchEvent
		let event = new PaintTouchEvent({scene} as any, original, type, rect, {} as any)
		event.$touch = touch
		input.feed(event, [rect])
	}

	feed('touchstart', 10)
	part.dispose()
	let replacement = new PaintEvents(rect, {}, ['tap', handler])
	expect(rect.hasListenerType('tap')).toBe(false)
	replacement.afterConnectCallback()
	feed('touchend', 30)
	expect(handler).not.toHaveBeenCalled()

	feed('touchstart', 60)
	feed('touchend', 80)
	expect(handler).toHaveBeenCalledOnce()
	replacement.dispose()
	scene.dispose()
})
