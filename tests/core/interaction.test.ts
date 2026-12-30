import './setup'
import {describe, expect, test, vi} from 'vitest'
import {Matrix} from 'ff-kit'
import {PaintComponent, PaintGroup, PaintMouseEvent, PaintScene, Rect, Transition, fade, paint} from 'lupos.paint'
import {createTarget} from './svg-host'


/** Give the detached test host an identity client transform. */
function fixture() {
	let view = createTarget({interactable: true})
	let win = view.el.ownerDocument.defaultView!
	let matrix = {a: 1, d: 1, b: 0, c: 0, e: 0, f: 0}
	Object.defineProperty(view.el, 'getScreenCTM', {value: () => matrix})

	/** Let happy-dom bubble from the resolved SVG element into the host. */
	function send(rect: Rect, type = 'click', id = 1) {
		let event = new win.PointerEvent(type, {bubbles: true, cancelable: true, clientX: 45, clientY: 4, pointerId: id})
		view.getElement(rect)!.dispatchEvent(event)
		return event
	}

	return {view, send}
}


describe('Delegated paint interaction', () => {
	test('propagates through the original ancestors and converts listener coordinates', async () => {
		let {view, send} = fixture()
		let scene = new PaintScene(view)
		let group = new PaintGroup()
		let rect = new Rect(40, 10)
		view.viewport.transform = Matrix.i().translate(10, 0)
		group.transform = Matrix.i().translate(5, 0)
		rect.layout = {shift: {x: 20, y: 0}}
		group.append(rect)
		scene.mount(group)
		await scene.untilRendered()

		let trace: number[] = []
		rect.on('click', e => {
			trace.push(e.localPoint.x)
			expect(e.target).toBe(rect)
			expect(e.scenePoint.x).toBe(35)
			e.preventDefault()
			rect.remove()
		})
		group.on('click', e => {
			trace.push(e.localPoint.x)
			expect(e.currentTarget).toBe(group)
			e.stopPropagation()
		})
		group.once('click', () => trace.push(1))
		scene.root.on('click', () => trace.push(-1))

		expect(send(rect).defaultPrevented).toBe(true)
		expect(trace).toEqual([10, 30, 1])
		scene.dispose()
	})

	test('template handlers keep component context across disable and reconnect', async () => {
		/** Count clicks on a template child and emit a local component event. */
		class Button extends PaintComponent<{confirm(value: number): void}> {
			count = 0

			protected override render() {
				return paint`<Rect .width=${50} .height=${20} @click=${this.click} />`
			}

			private click(e: PaintMouseEvent) {
				this.fire('confirm', this.count += e.scenePoint.y)
			}
		}

		let {view, send} = fixture()
		let scene = new PaintScene(view)
		let button = new Button()
		let values: number[] = []
		button.on('confirm', value => values.push(value))
		scene.mount(button)
		await scene.untilRendered()
		let rect = button.children[0] as Rect
		send(rect)
		view.interactable = false
		send(rect)
		view.interactable = true
		view.interactable = true
		send(rect)
		scene.removeRenderer(view)
		scene.addRenderer(view)
		await scene.untilRendered()
		send(rect)
		expect(values).toEqual([4, 8, 12])
		scene.dispose()
	})

	test('a leaving branch ignores input until its template reconnects', async () => {
		class Button extends PaintComponent {

			/** Whether the target is visible. Reversing its leave reuses the same instance. */
			show = true

			protected override render() {
				return paint`
					<lu:if ${this.show} cache>
						<PaintGroup :transition.leave=${fade({duration: 100})}>
							<Rect .width=${50} .height=${20} />
						</PaintGroup>
					</lu:if>
				`
			}
		}

		let {view, send} = fixture()
		let scene = new PaintScene(view)
		scene.transitions.manual = true
		let button = new Button()
		scene.mount(button)
		await scene.untilRendered()
		let rect = (button.children[0] as PaintGroup).children[0] as Rect
		let click = vi.fn()
		rect.on('click', click)

		button.show = false
		await scene.untilRendered()
		scene.transitions.advance(50)
		await scene.untilRendered()
		expect(rect.worldOpacity).toBeGreaterThan(0)
		send(rect)
		expect(click).not.toHaveBeenCalled()

		button.show = true
		await scene.transitions.untilEnd()
		send(rect)
		expect(click).toHaveBeenCalledOnce()
		scene.dispose()
	})

	test('hover differences skip shared ancestors and track individual pointer IDs', async () => {
		let {view, send} = fixture()
		let scene = new PaintScene(view)
		let a = new Rect(50, 10)
		let b = new Rect(50, 10)
		scene.root.append(a, b)
		await scene.untilRendered()

		let trace: string[] = []
		scene.root.on('pointerenter', e => trace.push('root' + e.pointerId))
		a.on('pointerleave', e => {
			expect(e.relatedTarget).toBe(b)
			trace.push('left')
		})
		b.on('pointerover', () => trace.push('over'))
		b.on('pointerenter', () => trace.push('entered'))

		send(a, 'pointermove')
		send(a, 'pointermove', 2)
		send(b, 'pointermove')
		send(b, 'pointermove')
		expect(trace).toEqual(['root1', 'root2', 'left', 'over', 'entered'])
		scene.dispose()
	})

	test('logical capture stays local to a view and ends on ancestor disable', async () => {
		let {view, send} = fixture()
		let peer = fixture()
		let scene = new PaintScene(view, peer.view)
		let group = new PaintGroup()
		let rect = new Rect(50, 10)
		let other = new Rect(50, 10)
		group.append(rect)
		scene.root.append(group, other)
		await scene.untilRendered()

		let trace: string[] = []
		Object.assign(view.el, {
			setPointerCapture: vi.fn(),
			hasPointerCapture: () => true,
			releasePointerCapture: vi.fn(),
		})
		group.on('pointerdown', e => e.setPointerCapture())
		group.on('gotpointercapture', () => trace.push('got'))
		group.on('pointermove', e => trace.push(String(e.hasPointerCapture())))
		group.on('lostpointercapture', () => trace.push('lost'))
		send(rect, 'pointerdown')
		expect(view.getPointerCapture(1)).toBe(group)
		expect(peer.view.getPointerCapture(1)).toBeNull()
		send(other, 'pointermove')
		group.disabled = true
		await scene.untilRendered()
		expect(view.getPointerCapture(1)).toBeNull()
		expect(trace).toEqual(['got', 'true', 'lost'])
		expect(view.el.releasePointerCapture).toHaveBeenCalledOnce()
		scene.dispose()
	})

	test('activation uses the shared ancestor and cancellation suppresses a following click', async () => {
		let {view, send} = fixture()
		let scene = new PaintScene(view)
		let group = new PaintGroup()
		let a = new Rect(50, 10)
		let b = new Rect(50, 10)
		group.append(a, b)
		scene.mount(group)
		await scene.untilRendered()

		let targets: unknown[] = []
		group.on('click', e => targets.push(e.target))
		send(a, 'pointerdown')
		send(b, 'pointerup')
		send(b)
		send(a, 'pointerdown')
		send(a, 'pointercancel')
		send(a)
		expect(targets).toHaveLength(1)
		expect(targets[0]).toBe(group)
		scene.dispose()
	})

	test('ignores unrelated native SVG content and leaves custom events local', async () => {
		let {view, send} = fixture()
		let scene = new PaintScene(view)
		let child = new Rect(50, 10)
		let group = new PaintGroup<{select(): void}>()
		let parent = new PaintGroup<{select(): void}>()
		let selected = vi.fn()
		let clicked = vi.fn()
		parent.on('select', selected)
		parent.on('click', clicked)
		group.append(child)
		parent.append(group)
		scene.mount(parent)
		await scene.untilRendered()

		let extra = view.el.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'rect')
		view.el.appendChild(extra)
		extra.dispatchEvent(new view.el.ownerDocument.defaultView!.MouseEvent('click', {bubbles: true}))
		group.fire('select')
		expect(selected).not.toHaveBeenCalled()
		expect(clicked).not.toHaveBeenCalled()
		send(child)
		expect(clicked).toHaveBeenCalledOnce()
		scene.dispose()
	})

	test('deferred targets suspend input until their latest successful presentation', async () => {
		let {view, send} = fixture()
		let scene = new PaintScene()
		scene.addRenderer(view, {deferDuringTransitions: true})
		scene.transitions.manual = true
		let rect = new Rect(50, 10)
		let clicks = vi.fn()
		rect.on('click', clicks)
		scene.mount(rect)
		await scene.untilRendered()

		new Transition(rect).enter(fade({duration: 100}))
		await scene.untilRendered()
		send(rect)
		expect(clicks).not.toHaveBeenCalled()
		scene.transitions.finish()
		await scene.transitions.untilEnd()
		send(rect)
		expect(clicks).toHaveBeenCalledOnce()
		scene.dispose()
	})
})
