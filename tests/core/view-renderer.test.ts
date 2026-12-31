import './setup'
import {describe, expect, test, vi} from 'vitest'
import {Box, Matrix} from 'ff-kit'
import {
	ClipPath, Image, Mask, PaintGroup, PaintScene, PaintView, Rect, RichText, Text, Transition, fade,
} from 'lupos.paint'
import {createTarget} from './svg-host'


describe('Shared renderer views', () => {
	test('camera queries share an inverse without exposing it to mutation', () => {
		let {viewport} = createTarget()
		viewport.transform = Matrix.i().scale(2)
		let inverse = vi.spyOn(viewport.transform, 'tryInverse')
		viewport.viewToSceneTransform!.reset()
		expect(viewport.viewToScene({x: 4, y: 6})).toMatchObject({x: 2, y: 3})
		expect(viewport.getVisibleBox(20, 40)?.width).toBe(10)
		expect(inverse).toHaveBeenCalledTimes(1)

		viewport.transform = Matrix.zero()
		expect(viewport.viewToSceneTransform).toBeNull()
		expect(() => viewport.viewToScene({x: 4, y: 6})).toThrow('singular')
		viewport.transform = Matrix.i()
		expect(viewport.viewToScene({x: 4, y: 6})).toMatchObject({x: 4, y: 6})
	})

	test('manual assignment cancels pending fits even when the matrix is unchanged', async () => {
		let view = createTarget({width: 100, height: 50, fitContent: true})
		let scene = new PaintScene(view)
		scene.mount(new Rect(10, 5))
		view.fitToContent()
		view.viewport.transform = Matrix.i()
		await scene.untilRendered()

		expect(view.fitContent).toBe(false)
		expect(view.viewport.transform.isI()).toBe(true)
		scene.dispose()
	})

	test('an anchor follows its ancestors until playback ends even if a leave frame remains', async () => {
		let renderer = createTarget()
		let scene = new PaintScene(renderer)
		let view = new PaintView(renderer)
		let group = new PaintGroup()
		let rect = new Rect(20, 10)
		group.appendChild(rect)
		scene.mount(group)
		scene.transitions.manual = true
		await scene.untilRendered()

		view.viewer.anchorElement(rect)
		let leave = new Transition(group, true)
		leave.leave(fade({duration: 100}))
		await scene.untilRendered()
		scene.transitions.advance(50)
		await scene.untilRendered()
		expect(view.viewer.hasAnchored()).toBe(true)

		scene.transitions.advance(50)
		await scene.transitions.untilEnd()
		expect(group.worldOpacity).toBe(0)
		expect(view.viewer.hasAnchored()).toBe(false)
		leave.cancel()
		view.dispose()
		scene.dispose()
	})

	test('an immediate command supersedes a pending animation and settles after presentation', async () => {
		let renderer = createTarget()
		let scene = new PaintScene(renderer)
		let view = new PaintView(renderer, {viewer: {limitViewRange: false}})
		let camera = view.viewer
		let events: string[] = []
		camera.on('view-transition-started', () => events.push('start'))
		camera.on('view-updated', () => events.push('update'))
		camera.on('view-transition-ended', () => events.push('end'))
		camera.on('view-update-ended', () => events.push('settled'))

		camera.moveBy({x: 10, y: 0})
		camera.options.transition = false
		camera.moveBy({x: 5, y: 0})
		expect(camera.currentPosition.x).toBe(15)
		expect(events).toEqual(['start'])

		await scene.untilRendered()
		expect(events).toEqual(['start', 'update', 'end', 'settled'])
		view.dispose()
		scene.dispose()
	})

	test('window blur follows the renderer across documents and stops after disposal', () => {
		let renderer = createTarget()
		let first = renderer.el.ownerDocument.defaultView!
		let second = createTarget().el.ownerDocument.defaultView!
		let scene = new PaintScene(renderer)
		let view = new PaintView(renderer)
		let cancel = vi.spyOn(view.interactions, 'cancel')

		renderer.appendTo(first.document.body)
		first.dispatchEvent(new first.Event('blur'))
		expect(cancel).toHaveBeenCalledTimes(1)

		renderer.appendTo(second.document.body)
		first.dispatchEvent(new first.Event('blur'))
		expect(cancel).toHaveBeenCalledTimes(1)
		second.dispatchEvent(new second.Event('blur'))
		expect(cancel).toHaveBeenCalledTimes(2)

		view.dispose()
		cancel.mockClear()
		second.dispatchEvent(new second.Event('blur'))
		expect(cancel).not.toHaveBeenCalled()
		scene.dispose()
		renderer.remove()
	})

	test('repeated activation keeps a single connection and transfers controls between scenes', () => {
		let renderer = createTarget({interactable: true})
		let first = new PaintScene(renderer)
		let second = new PaintScene()
		let view = new PaintView(renderer, {enabled: false})
		let connect = vi.spyOn(view.input, 'connect')
		expect(renderer.interactable).toBe(false)

		view.enabled = true
		view.enabled = true
		expect(connect).toHaveBeenCalledTimes(1)
		expect(first.root.hasListenerType('wheel')).toBe(true)

		first.removeRenderer(renderer)
		expect(first.root.hasListenerType('wheel')).toBe(false)
		second.addRenderer(renderer)
		expect(connect).toHaveBeenCalledTimes(2)
		expect(second.root.hasListenerType('wheel')).toBe(true)

		view.enabled = false
		view.dispose()
		expect(second.root.hasListenerType('wheel')).toBe(false)
		expect(renderer.interactable).toBe(true)
		first.dispose()
		second.dispose()
	})

	test('creating an overlay leaves input connected and respects disabled views', () => {
		let renderer = createTarget()
		let scene = new PaintScene(renderer)
		let view = new PaintView(renderer, {enabled: false})
		let disconnect = vi.spyOn(view.input, 'disconnect')
		let overlay = view.overlay.renderer
		expect(disconnect).not.toHaveBeenCalled()
		expect(overlay.interactable).toBe(false)
		expect(overlay.el.style.display).toBe('none')

		view.enabled = true
		expect(overlay.interactable).toBe(true)
		expect(overlay.el.style.display).toBe('')
		view.dispose()
		scene.dispose()
	})

	test('the overlay follows its view across host changes', () => {
		let renderer = createTarget()
		let document = renderer.el.ownerDocument
		let first = document.createElement('div')
		let second = document.createElement('div')
		renderer.appendTo(first)

		let view = new PaintView(renderer)
		let overlay = view.overlay
		expect(overlay.renderer.el.parentElement).toBe(first)
		renderer.remove()
		expect(overlay.renderer.el.parentElement).toBeNull()
		renderer.appendTo(second)
		expect(overlay.renderer.el.parentElement).toBe(second)

		view.dispose()
		renderer.appendTo(first)
		expect(overlay.renderer.el.parentElement).toBeNull()
		renderer.remove()
	})

	test('view disposal releases both renderers and suspended navigation listeners', () => {
		let renderer = createTarget()
		let scene = new PaintScene(renderer)
		let view = new PaintView(renderer)
		let overlay = view.overlay.renderer
		expect(PaintView.of(overlay)).toBe(view)

		let win = overlay.el.ownerDocument.defaultView!
		let press = () => overlay.el.dispatchEvent(new win.MouseEvent('mousedown', {cancelable: true}))
		expect(press()).toBe(false)

		view.enabled = false
		expect(scene.root.hasListenerType('wheel')).toBe(false)
		view.enabled = true
		expect(scene.root.hasListenerType('wheel')).toBe(true)

		view.dispose()
		expect(PaintView.of(renderer)).toBeUndefined()
		expect(PaintView.of(overlay)).toBeUndefined()
		expect(press()).toBe(true)
		expect(scene.root.hasListenerType('wheel')).toBe(false)
		scene.dispose()
	})

	test('managed dimensions, background and culling coalesce without touching a peer', async () => {
		let main = createTarget()
		let view = createTarget()
		let scene = new PaintScene(main, view)
		let rect = new Rect(20, 10)
		rect.transform = Matrix.i().translate(120, 0)
		scene.mount(rect)
		await scene.untilRendered()

		let draw = vi.spyOn(view, 'render')
		let peer = vi.spyOn(main, 'render')
		let measure = vi.spyOn(rect, '$measure')
		view.resize(100, 50)
		view.background = 'gold'
		await scene.untilRendered()

		expect(draw).toHaveBeenCalledTimes(1)
		expect(view.localBox).toEqual(new Box(0, 0, 100, 50))
		expect(view.viewport.bounds).toEqual(view.localBox)
		expect(view.getElement(rect)).toBeNull()
		expect(view.el.children[1].getAttribute('fill')).toBe('gold')
		expect(main.el.hasAttribute('width')).toBe(false)
		expect(main.getElement(rect)).toBeTruthy()

		view.culling = false
		view.background = null
		await scene.untilRendered()
		expect(view.getElement(rect)).toBeTruthy()
		expect(view.el.children.length).toBe(2)

		view.culling = true
		view.viewport.bounds = new Box(120, 0, 50, 50)
		view.resize(80, 60)
		await scene.untilRendered()
		expect(view.getElement(rect)).toBeTruthy()
		view.viewport.bounds = undefined
		await scene.untilRendered()
		expect(view.getElement(rect)).toBeNull()
		expect(peer).not.toHaveBeenCalled()
		expect(measure).not.toHaveBeenCalled()
		scene.dispose()
	})

	test('fit includes offscreen branches, reuses unchanged geometry and yields to manual navigation', async () => {
		let view = createTarget({width: 220, height: 120, fitContent: true, padding: 10})
		let scene = new PaintScene(view)
		let a = new Rect(20, 10)
		let b = new Rect(20, 10)
		b.transform = Matrix.i().translate(380, 0)
		let draw = vi.spyOn(view, 'render')
		scene.root.append(a, b)
		await scene.untilRendered()

		expect(draw).toHaveBeenCalledTimes(1)
		expect(view.viewport.transform).toEqual(Matrix.i().scale(0.5).translate(10, 57.5))
		expect(view.getElement(b)).toBeTruthy()
		let sample = vi.spyOn(b, 'paintedBox', 'get')
		a.fill = 'blue'
		await scene.untilRendered()
		expect(sample).not.toHaveBeenCalled()

		b.remove()
		await scene.untilRendered()
		expect(view.viewport.transform).toEqual(Matrix.i().scale(10).translate(10, 10))
		view.viewport.transform = Matrix.i()
		a.width = 40
		await scene.untilRendered()
		expect(view.fitContent).toBe(false)
		expect(view.viewport.transform.isI()).toBe(true)

		view.padding = [10, 30, 10, 10]
		view.fitToContent()
		await scene.untilRendered()
		expect(view.viewport.transform).toEqual(Matrix.i().scale(4.5).translate(10, 37.5))
		a.width = 10
		await scene.untilRendered()
		expect(view.viewport.transform.a).toBe(4.5)
		scene.dispose()
	})

	test('deferred views keep old native dimensions and fit once after transitions', async () => {
		let view = createTarget({width: 100, height: 50, fitContent: true})
		let scene = new PaintScene()
		scene.addRenderer(view, {deferDuringTransitions: true})
		scene.transitions.manual = true
		let rect = new Rect(20, 10)
		scene.mount(rect)
		await scene.untilRendered()
		let draw = vi.spyOn(view, 'render')
		new Transition(rect).enter(fade({duration: 100}))
		view.resize(300, 150)
		view.background = 'red'
		await scene.untilRendered()
		expect(view.el.getAttribute('width')).toBe('100')
		expect(view.viewport.transform.a).toBe(5)
		scene.transitions.finish()
		await scene.transitions.untilEnd()
		expect(draw).toHaveBeenCalledTimes(1)
		expect(view.el.getAttribute('width')).toBe('300')
		expect(view.viewport.transform.a).toBe(15)
		scene.dispose()
	})

	test('simplification is local, reversible and independent of exported detail', async () => {
		let main = createTarget()
		let view = createTarget({simplifyDetails: true})
		let scene = new PaintScene(main, view)
		let text = new Text('Hello')
		let rich = new RichText()
		let image = new Image('', 32, 24)
		image.placeholder = 'pink'
		scene.root.append(text, rich, image)
		await scene.untilRendered()

		for (let node of [text, rich, image]) {
			expect(view.getElement(node)?.localName).toBe('rect')
		}
		expect(view.getElement(image)?.getAttribute('fill')).toBe('pink')
		expect(main.getElement(text)?.localName).toBe('text')
		expect((await view.exportSVG()).querySelector('text')?.textContent).toBe('Hello')
		text.color = 'green'
		await scene.untilRendered()
		expect(view.getElement(text)?.getAttribute('fill')).toBe('green')
		view.simplifyDetails = false
		await scene.untilRendered()
		expect(view.getElement(text)?.localName).toBe('text')
		expect(view.getElement(image)?.localName).toBe('g')
		scene.dispose()
	})
})


describe('Shared export geometry', () => {
	test('sizes, scales, pads and centers art independently of the live view', async () => {
		let view = createTarget({background: 'white'})
		let scene = new PaintScene(view)
		scene.mount(new Rect(20, 10))

		let fit = await view.exportSVG({width: 100, height: 100, scale: 8, padding: [10, 20]})
		expect(fit.getAttribute('viewBox')).toBe('0 0 100 100')
		expect(fit.children[1].getAttribute('fill')).toBe('white')
		expect(fit.lastElementChild?.getAttribute('transform')).toBe(Matrix.i().scale(3).translate(20, 35).toString())
		let single = await view.exportSVG({width: 100, padding: [5, 10], background: null})
		expect(single.getAttribute('height')).toBe('50')
		expect(single.children.length).toBe(2)
		expect((await view.exportSVG({height: 30})).getAttribute('width')).toBe('60')
		expect((await view.exportSVG({scale: 3})).getAttribute('viewBox')).toBe('0 0 60 30')
		await expect(view.exportSVG({width: 10, padding: 8})).rejects.toThrow('dimensions')
		scene.dispose()
	})

	test('subtree exports preserve ancestor effects while omitting unrelated siblings', async () => {
		let view = createTarget()
		let scene = new PaintScene(view)
		let parent = new PaintGroup()
		parent.transform = Matrix.i().translate(20, 40)
		parent.opacity = 0.4
		parent.clipPath = new ClipPath(new Rect(8, 5).getPath())
		parent.mask = new Mask(new Rect(8, 5, 'white'))
		let leaf = new Rect(10, 5, 'green')
		parent.append(leaf, new Rect(300, 300, 'red'))
		scene.mount(parent)

		let output = await view.exportSVG({root: leaf})
		expect(output.getAttribute('viewBox')).toBe('20 40 10 5')
		expect(output.querySelector('[fill="red"]')).toBeNull()
		let group = output.querySelector('[fill="green"]')!.parentElement!
		expect(group.getAttribute('opacity')).toBe('0.4')
		expect(group.getAttribute('transform')).toBe(parent.transform.toString())
		expect(group.getAttribute('clip-path')).toContain('url(#')
		expect(group.getAttribute('mask')).toContain('url(#')
		expect((await view.exportSVG({root: parent})).querySelector('[fill="red"]')).toBeTruthy()
		leaf.remove()
		await expect(view.exportSVG({root: leaf})).rejects.toThrow('belong')
		scene.dispose()
	})
})
