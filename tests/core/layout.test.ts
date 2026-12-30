import './setup'
import {Matrix} from 'ff-kit'
import {describe, expect, test, vi} from 'vitest'
import {
	Circle, Column, Layout, LayoutAxis, LayoutConstraints, MemoryRenderer,
	PaintComponent, PaintGroup, PaintScene, Rect, Row, Text,
} from '../../out/index.js'


describe('Layout contracts', () => {
	test('tight, loose and zero offers preserve authored geometry', () => {
		let tight = LayoutConstraints.exact(0, null)
		expect(tight.hasDefiniteWidth).toBe(true)
		expect(tight.hasDefiniteHeight).toBe(false)
		let rect = new Rect(10, 20)
		expect(rect.layoutAxes).toBe(LayoutAxis.Both)
		expect(rect.measureFor(tight)?.width).toBe(0)
		expect(rect.actualWidth).toBe(10)
		expect(rect.intrinsicSizes).toEqual({minWidth: 10, maxWidth: 10, minHeight: 20, maxHeight: 20})
		let row = new Row()
		row.append(rect)
		row.padding = [2, 3, 4, 5]
		expect(row).toBeInstanceOf(Layout)
		expect(row.isComponent()).toBe(true)
		expect(row.measureFor({})).toEqual({x: 0, y: 0, width: 18, height: 26})
		expect(row.measureFor({maxWidth: 40})?.width).toBe(18)
		expect(row.measureFor(LayoutConstraints.exact(40, 0))?.width).toBe(40)
		expect(row.measureFor(tight)?.width).toBe(0)
		rect.width = 15
		expect(row.measureFor({})?.width).toBe(23)
		expect(row.width).toBeNull()
	})

	test('padding and explicit whitespace survive empty and overflowing layouts', async () => {
		let row = new Row()
		let scene = new PaintScene()
		row.width = 100
		row.height = 60
		row.minWidth = 110
		row.maxHeight = 40
		row.padding = [3, 4, 5]
		scene.mount(row)
		await scene.untilRendered()
		expect(row.contentBox).toEqual({x: 4, y: 3, width: 102, height: 32})
		expect(row.localBox).toEqual({x: 0, y: 0, width: 110, height: 40})
		let rect = new Rect(150, 8)
		row.append(rect)
		await scene.untilRendered()
		expect(row.layoutBox?.width).toBe(110)
		expect(row.localBox?.width).toBe(154)
		expect(rect.width).toBe(150)
		scene.dispose()
	})

	test('scaling and negative origins use parent coordinates and retain authored translation', async () => {
		let scene = new PaintScene()
		let row = new Row()
		let circle = new Circle(5)
		let next = new Rect(10, 2)
		circle.transform = Matrix.i().scaleSelf(2, 3).translateSelf(2, 0)
		row.padding = 4
		row.append(circle, next)
		scene.mount(row)
		await scene.untilRendered()
		expect(circle.worldBox).toEqual({x: 6, y: 4, width: 20, height: 30})
		expect(next.worldBox?.x).toBe(24)
		expect(row.layoutBox).toEqual({x: 0, y: 0, width: 38, height: 38})
		scene.dispose()
	})

	test('snapshot layout inputs and ignore equivalent replacements', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let row = new Row()
		let rect = new Rect(10, 3)
		let margin: [number, number] = [1, 2]
		let shift = {x: 3, y: 5}
		rect.layout = {margin, shift}
		margin[0] = 99
		shift.y = 100
		row.append(rect)
		scene.mount(row)
		await scene.untilRendered()
		expect(rect.worldBox).toEqual({x: 5, y: 6, width: 10, height: 3})
		expect(Object.isFrozen(rect.layout?.shift)).toBe(true)
		rect.layout = {margin: [1, 2], shift: {x: 3, y: 5}}
		await scene.untilRendered()
		expect(renderer.frames).toHaveLength(1)
		rect.layout = null
		await scene.untilRendered()
		expect(rect.worldBox?.x).toBe(0)
		scene.dispose()
	})

	test('an opt-in component delegates allocation through its direct layout root', async () => {
		/** One responsive child and one independent decoration. */
		class Card extends PaintComponent {

			/** The sole source of preferred dimensions. */
			readonly body = new Column()

			protected override get layoutRoot() {
				return this.body
			}

			protected override render() {
				return [this.body, new Rect(200, 2)]
			}
		}

		let row = new Row()
		let card = new Card()
		let scene = new PaintScene()
		let text = new Text('abcdef')
		text.measurer = value => ({width: 5 * value.length})
		row.width = 15
		card.body.append(text)
		row.append(card)
		scene.mount(row)
		scene.connectComponent(card)
		await scene.untilRendered()
		expect(text.lines.map(line => line.text)).toEqual(['abc', 'def'])
		expect(card.layoutBox?.width).toBe(15)
		expect(card.localBox?.width).toBe(200)
		row.width = 10
		await scene.untilRendered()
		expect(text.lines).toHaveLength(3)
		scene.dispose()
	})

	test('ordinary groups ignore flex instructions and reject invalid delegated roots', async () => {
		let group = new PaintGroup()
		let scene = new PaintScene()
		let rect = new Rect(4, 5)
		group.append(rect)
		scene.mount(group)
		await scene.untilRendered()
		let measure = vi.spyOn(group, '$measure')
		rect.layout = {grow: 1}
		await scene.untilRendered()
		expect(measure).not.toHaveBeenCalled()

		/** Delegating to another parent's child is a mistake. */
		class Invalid extends PaintComponent {
			protected override get layoutRoot() {
				return rect
			}
		}

		expect(() => new Invalid().measureFor({})).toThrow('direct child')
		scene.dispose()
	})
})
