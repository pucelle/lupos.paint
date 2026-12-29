import './setup'
import {describe, expect, test} from 'vitest'
import {Column, Flex, MemoryRenderer, PaintComment, PaintScene, Rect, Row} from '../../out/index.js'


describe('Flex containers', () => {
	test('rectangles grow with their slots and retain authored dimensions', async () => {
		let scene = new PaintScene()
		let row = new Row()
		row.width = 600
		row.gap = 10
		let a = new Rect(100, 5)
		let b = new Rect(100, 5)
		let c = new Rect(100, 5)
		b.layout = {grow: 1}
		c.layout = {grow: 3}
		row.append(a, new PaintComment(), b, c)
		scene.mount(row)
		await scene.untilRendered()
		expect(a.layoutOffset.x).toBe(0)
		expect(b.layoutOffset.x).toBe(110)
		expect(c.layoutOffset.x).toBe(290)
		expect(b.localBox?.width).toBe(170)
		expect(b.width).toBe(100)
		b.layout = {grow: 1, maxWidth: 150}
		await scene.untilRendered()
		expect(c.layoutOffset.x).toBe(270)
		scene.dispose()
	})

	test('all four directions preserve drawing order, comments and invisible slots', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let flex = new Flex()
		let a = new Rect(20, 10)
		let b = new Rect(15, 5)
		flex.width = 90
		flex.height = 60
		flex.gap = 2
		flex.append(a, new PaintComment(), b)
		scene.mount(flex)
		await scene.untilRendered()
		expect(b.layoutOffset.x).toBe(22)
		flex.direction = 'row-reverse'
		await scene.untilRendered()
		expect([a.layoutOffset.x, b.layoutOffset.x]).toEqual([70, 53])
		expect(renderer.items).toEqual([a, b])
		flex.direction = 'column'
		await scene.untilRendered()
		expect(b.layoutOffset.y).toBe(12)
		flex.direction = 'column-reverse'
		a.visible = false
		await scene.untilRendered()
		expect([a.layoutOffset.y, b.layoutOffset.y]).toEqual([50, 43])
		expect(renderer.items).toEqual([b])
		scene.dispose()
	})

	test('cross alignment, asymmetric margins and stretch', async () => {
		let scene = new PaintScene()
		let row = new Row()
		row.height = 60
		row.alignItems = 'center'
		let first = new Rect(10, 20)
		let second = new Rect(10, 10)
		let third = new Column()
		first.layout = {margin: [2, 3, 4, 5]}
		second.layout = {alignSelf: 'end'}
		third.layout = {alignSelf: 'stretch', basis: 30, margin: [2, 0]}
		row.append(first, second, third)
		scene.mount(row)
		await scene.untilRendered()
		expect(first.layoutOffset).toEqual({x: 5, y: 19})
		expect(second.layoutOffset).toEqual({x: 18, y: 50})
		expect(third.layoutBox).toEqual({x: 0, y: 0, width: 30, height: 56})
		expect(row.intrinsicSizes.minWidth).toBe(28)
		third.layout = null
		await scene.untilRendered()
		expect(third.layoutBox?.height).toBe(0)
		scene.dispose()
	})

	test('distribute remaining space after gaps and handle a single child', async () => {
		let row = new Row()
		let scene = new PaintScene()
		row.width = 90
		row.gap = 10
		let a = new Rect(10, 2)
		let b = new Rect(10, 2)
		row.append(a, b)
		scene.mount(row)
		for (let [mode, start, end] of [
			['start', 0, 20],
			['center', 30, 50],
			['end', 60, 80],
			['space-between', 0, 80],
			['space-around', 15, 65],
			['space-evenly', 20, 60],
		] as const) {
			row.justifyContent = mode
			await scene.untilRendered()
			expect([a.layoutOffset.x, b.layoutOffset.x]).toEqual([start, end])
		}

		b.remove()
		row.justifyContent = 'space-between'
		await scene.untilRendered()
		expect(a.layoutOffset.x).toBe(0)
		scene.dispose()
	})
})
