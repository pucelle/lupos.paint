import './setup'
import {Matrix} from 'ff-kit'
import {describe, expect, test, vi} from 'vitest'
import {Column, MemoryRenderer, PaintComment, PaintGroup, PaintScene, Rect, Row, Text} from '../../out/index.js'


describe('Incremental layout', () => {
	test('a shift is applied after placement without remeasuring or moving siblings', async () => {
		let row = new Row()
		let scene = new PaintScene()
		let a = new Rect(10, 10)
		let b = new Rect(10, 20)
		a.transform = Matrix.i().scaleSelf(2, 2)
		row.append(a, b)
		scene.mount(row)
		await scene.untilRendered()
		let measure = vi.spyOn(row, '$measure')
		let arrange = vi.spyOn(row, '$arrange')
		let update = vi.spyOn(b, '$updateWorld')
		a.layout = {shift: {x: -5, y: 12}}
		await scene.untilRendered()
		expect(a.layoutOffset).toEqual({x: 0, y: 0})
		expect(a.worldBox).toEqual({x: -5, y: 12, width: 20, height: 20})
		expect(b.worldBox?.x).toBe(20)
		expect(row.layoutBox).toEqual({x: 0, y: 0, width: 30, height: 20})
		expect(row.localBox).toEqual({x: -5, y: 0, width: 35, height: 32})
		expect(measure).not.toHaveBeenCalled()
		expect(arrange).not.toHaveBeenCalled()
		expect(update).not.toHaveBeenCalled()
		a.layout = null
		await scene.untilRendered()
		expect(row.localBox).toEqual(row.layoutBox)
		scene.dispose()
	})

	test('justify only arranges, comments and attaching renderers preserve measurement', async () => {
		let row = new Row()
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let a = new Rect(4, 4)
		row.width = 20
		row.append(a)
		scene.mount(row)
		await scene.untilRendered()
		let measure = vi.spyOn(row, '$measure')
		let arrange = vi.spyOn(row, '$arrange')
		row.justifyContent = 'center'
		await scene.untilRendered()
		expect(a.worldBox?.x).toBe(8)
		expect(arrange).toHaveBeenCalledTimes(1)
		row.prepend(new PaintComment())
		scene.addRenderer(new MemoryRenderer())
		await scene.untilRendered()
		expect(measure).not.toHaveBeenCalled()
		expect(arrange).toHaveBeenCalledTimes(1)
		expect(renderer.frames).toHaveLength(2)
		scene.dispose()
	})

	test('a fixed frame stops measurement while overflow reaches the outer bounds', async () => {
		let scene = new PaintScene()
		let outer = new Column()
		let frame = new Row()
		frame.width = 30
		frame.height = 20
		let inside = new Rect(10, 10)
		let next = new Rect(10, 10)
		frame.append(inside)
		outer.append(frame, next)
		scene.mount(outer)
		await scene.untilRendered()
		let measure = vi.spyOn(outer, '$measure')
		let arrange = vi.spyOn(outer, '$arrange')
		inside.height = 45
		await scene.untilRendered()
		expect(measure).not.toHaveBeenCalled()
		expect(arrange).not.toHaveBeenCalled()
		expect(next.worldBox?.y).toBe(20)
		expect(outer.localBox?.height).toBe(45)
		expect(outer.layoutBox?.height).toBe(30)
		scene.dispose()
	})

	test('allocations reach previously clean descendants and reset on a same-scene move', async () => {
		let scene = new PaintScene()
		let group = new PaintGroup()
		let first = new Column()
		let second = new Column()
		let third = new Row()
		let text = new Text('abcdefgh')
		text.measurer = value => ({width: value.length * 5})
		text.layout = {grow: 1}
		first.width = 20
		first.append(second)
		second.append(third)
		third.append(text)
		scene.root.append(first, group)
		await scene.untilRendered()
		expect(text.lines).toHaveLength(2)
		let measure = vi.spyOn(text, '$measure')
		let arrange = vi.spyOn(third, '$arrange')
		first.width = 10
		await scene.untilRendered()
		expect(text.lines).toHaveLength(4)
		expect(measure).not.toHaveBeenCalled()
		expect(arrange).toHaveBeenCalledTimes(1)
		group.append(text)
		await scene.untilRendered()
		expect(text.lines).toHaveLength(1)
		expect(text.layout).toEqual({grow: 1})
		expect(text.layoutOffset).toEqual({x: 0, y: 0})
		scene.dispose()
	})

	test('a simultaneous resize escapes a previously queued fixed boundary', async () => {
		let scene = new PaintScene()
		let outer = new Column()
		let frame = new Row()
		frame.width = 20
		frame.height = 20
		let inside = new Rect(10, 10)
		let next = new Rect(10, 10)
		frame.append(inside)
		outer.append(frame, next)
		scene.mount(outer)
		await scene.untilRendered()
		inside.width = 12
		frame.height = 40
		await scene.untilRendered()
		expect(next.worldBox?.y).toBe(40)
		expect(outer.layoutBox?.height).toBe(50)
		scene.dispose()
	})
})
