import './setup'
import {describe, expect, test, vi} from 'vitest'
import {Box, Matrix} from 'ff-kit'
import {ClipPath, LinearGradient, Mask, PaintGroup, PaintScene, Pattern, RadialGradient, Rect} from 'lupos.paint'
import {createTarget} from './svg-host'


describe('SVG definitions and snapshots', () => {
	test('one definition per resource per target, with stable IDs across revisions', async () => {
		let main = createTarget()
		let preview = createTarget()
		let scene = new PaintScene(main, preview)
		let gradient = new LinearGradient([{offset: 0, color: 'red'}, {offset: 1, color: 'blue'}])
		let a = new Rect(20, 10, gradient)
		let b = new Rect(40, 20, gradient)
		a.stroke = gradient
		scene.root.append(a, b)
		await scene.untilRendered()
		let defs = main.el.firstElementChild!
		let other = preview.el.firstElementChild!
		let native = defs.firstElementChild!
		let id = native.id
		expect(defs.children.length).toBe(1)
		expect(other.firstElementChild!.id).not.toBe(id)
		expect(main.getElement(a)?.getAttribute('fill')).toBe(`url(#${id})`)
		expect(main.getElement(a)?.getAttribute('stroke')).toBe(`url(#${id})`)
		let write = vi.spyOn(native, 'setAttribute')
		let repaint = vi.spyOn(main.getElement(b)!, 'setAttribute')
		gradient.x2 = 20
		gradient.colorStops = [{offset: 0.5, color: 'orange', opacity: 0.6}]
		await scene.untilRendered()
		expect(write.mock.calls).toEqual([['x2', '20']])
		expect(repaint).not.toHaveBeenCalled()
		expect(native.id).toBe(id)
		expect(native.children.length).toBe(1)
		expect(native.firstElementChild!.getAttribute('stop-opacity')).toBe('0.6')

		a.remove()
		await scene.untilRendered()
		expect(defs.firstElementChild === native).toBe(true)
		scene.removeRenderer(main)
		expect(defs.childElementCount).toBe(0)
		expect(other.childElementCount).toBe(1)
		b.fill = null
		await scene.untilRendered()
		expect(other.childElementCount).toBe(0)
		scene.dispose()
	})

	test('nested mask, pattern and gradient update in place and release transitively', async () => {
		let target = createTarget()
		let scene = new PaintScene(target)
		let gradient = new RadialGradient()
		gradient.r = 3
		let tile = new Rect(2, 4, gradient)
		let pattern = new Pattern(tile)
		pattern.width = 8
		pattern.height = 6
		let mask = new Mask(new Rect(12, 14, pattern))
		let group = new PaintGroup()
		group.mask = mask
		let clip = new ClipPath(new Rect(6, 8).getPath())
		group.clipPath = clip
		group.append(new Rect(16, 18))
		scene.mount(group)
		await scene.untilRendered()

		let defs = target.el.firstElementChild!
		expect(defs.childElementCount).toBe(4)
		let content = defs.querySelector('pattern rect')!
		let native = target.getElement(group)!
		expect(native.getAttribute('clip-path')).toMatch(/^url\(#paint-/)
		expect(native.getAttribute('mask')).toMatch(/^url\(#paint-/)
		expect(defs.querySelector('path')?.getAttribute('d')).toBe(clip.path?.toSVGPathD())
		expect(content.getAttribute('width')).toBe('2')
		tile.width = 5
		gradient.r = 7
		clip.fillRule = 'evenodd'
		await scene.untilRendered()
		expect(content.getAttribute('width')).toBe('5')
		expect(defs.querySelector('[r]')?.getAttribute('r')).toBe('7')
		expect(defs.querySelector('path')?.getAttribute('clip-rule')).toBe('evenodd')
		group.mask = null
		await scene.untilRendered()
		expect(native.hasAttribute('mask')).toBe(false)
		expect(defs.childElementCount).toBe(1)
		group.clipPath = null
		await scene.untilRendered()
		expect(defs.childElementCount).toBe(0)
		scene.dispose()
	})

	test('transferring a gradient consumer from a tile to the live tree keeps its definition', async () => {
		let target = createTarget()
		let scene = new PaintScene(target)
		let tile = new Rect(6, 6, new LinearGradient())
		let pattern = new Pattern(tile)
		let rect = new Rect(30, 30, pattern)
		scene.mount(rect)
		await scene.untilRendered()
		let defs = target.el.firstElementChild!
		expect(defs.childElementCount).toBe(2)

		rect.fill = 'red'
		scene.mount(tile)
		await scene.untilRendered()
		expect(defs.childElementCount).toBe(1)
		let url = target.getElement(tile)!.getAttribute('fill')
		expect(url).toBe(`url(#${defs.firstElementChild!.id})`)
		tile.remove()
		await scene.untilRendered()
		expect(defs.childElementCount).toBe(0)
		scene.dispose()
	})

	test('exports all painted leaves independently of culling and rewrites definition URLs', async () => {
		let target = createTarget()
		await expect(target.exportSVG()).rejects.toThrow('attached')
		let scene = new PaintScene(target)
		let gradient = new LinearGradient()
		let a = new Rect(10, 20, gradient)
		let b = new Rect(5, 5, gradient)
		b.transform = Matrix.i().translate(50, 0)
		target.viewport.transform = Matrix.i().scale(2)
		target.viewport.bounds = new Box(0, 0, 40, 40)
		scene.root.append(a, b)
		await scene.untilRendered()
		expect(target.getElement(b)).toBeNull()
		let live = target.el.outerHTML
		let svg = await target.exportSVG({padding: 2, background: 'white'})
		expect(svg.parentNode).toBeNull()
		expect(svg.getAttribute('viewBox')).toBe('-2 -2 59 24')
		expect(svg.children[1].getAttribute('fill')).toBe('white')
		expect(svg.querySelectorAll('g rect').length).toBe(2)
		let id = svg.querySelector('[id]')!.id
		expect(id).not.toBe(target.el.querySelector('[id]')!.id)
		expect(svg.querySelector('g rect')?.getAttribute('fill')).toBe(`url(#${id})`)
		let crop = await target.exportSVG({useViewport: true})
		expect(crop.getAttribute('viewBox')).toBe('0 0 40 40')
		expect(crop.lastElementChild!.getAttribute('transform')).toBe(target.viewport.transform.toString())
		a.width = 11
		let xml = await target.exportString({bounds: new Box(1, 2, 3, 4), useViewport: true})
		expect(xml).toContain('viewBox="2 4 6 8"')
		expect(xml).toContain('width="11"')
		expect(target.el.outerHTML).toBe(live.replace('width="10"', 'width="11"'))
		expect((await target.exportBlob()).type).toBe('image/svg+xml')
		scene.dispose()
	})
})
