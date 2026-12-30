import './setup'
import {expect, test} from 'vitest'
import {PaintComponent, PaintScene, PaintTouchEvent, Rect, paint} from 'lupos.paint'


/** Static and conditional gesture registrations share the component receiver. */
class Gestures extends PaintComponent {

	/** Toggle without replacing the target. */
	active = true
	name: 'tap' | 'double-tap' = 'double-tap'
	calls: string[] = []

	/** Route the tap through a grouped receiver method alongside inline handlers. */
	recordTap(event: PaintTouchEvent) {
		this.calls.push(event.type)
	}

	/** Keep extra gesture parameters in the inline handler's inferred type. */
	protected override render() {
		return paint`<Rect
			@tap.once.stop=${this.recordTap}
			@slide:translate=${(event, moves) => this.calls.push(event.type + moves.x)}
			@slide=${(event, direction, start) => this.calls.push(event.type + direction + start.x)}
			@pinch-zoom:transform=${(event, matrix) => this.calls.push(event.type + matrix.a)}
			?:on=${this.active, this.name, event => this.calls.push('dynamic-' + event.type)}
			:on=${'hold:start', event => this.calls.push(event.type), {becomeHoldAfterDuration: 10}}
		/>`
	}
}


test('typed gesture slots preserve payloads, once, dynamic names and connection scope', async () => {
	let scene = new PaintScene()
	let view = new Gestures()
	scene.mount(view)
	await scene.untilRendered()
	let rect = view.children[0] as Rect

	/** Feed the same event class delivered by both view renderers. */
	function event(type: PaintTouchEvent['type']) {
		let input = {stopPropagation() {}} as TouchEvent
		return new PaintTouchEvent({scene} as any, input, type, rect, {} as any)
	}

	let tap = event('tap')
	rect.fire('tap', tap)
	rect.fire('tap', tap)
	expect(tap.propagationStopped).toBe(true)
	rect.fire('slide:translate', event('slide:translate'), {x: 3, y: 4})
	rect.fire('slide', event('slide'), 'right', {x: 1, y: 2})
	rect.fire('pinch-zoom:transform', event('pinch-zoom:transform'), {a: 2} as DOMMatrix)
	rect.fire('double-tap', event('double-tap'))
	expect(view.calls).toEqual(['tap', 'slide:translate3', 'slideright1', 'pinch-zoom:transform2', 'dynamic-double-tap'])

	view.name = 'tap'
	await scene.untilRendered()
	rect.fire('double-tap', event('double-tap'))
	rect.fire('tap', event('tap'))
	expect(view.calls.slice(5)).toEqual(['dynamic-tap'])
	view.active = false
	await scene.untilRendered()
	rect.fire('tap', event('tap'))
	expect(view.calls).toHaveLength(6)
	view.remove()
	expect(rect.hasListenerType('slide')).toBe(true)
	rect.fire('slide', event('slide'), 'left', {x: 1, y: 2})
	expect(view.calls.slice(6)).toEqual(['slideleft1'])
	scene.mount(view)
	await scene.untilRendered()
	rect.fire('tap', event('tap'))
	expect(view.calls).toHaveLength(7)
	scene.dispose()
})
