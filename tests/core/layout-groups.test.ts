import './setup'
import {Direction, Matrix} from 'ff-kit'
import {describe, expect, test, vi} from 'vitest'
import {Circle, Column, Contain, Image, PaintScene, Rect, Stack, Text} from '../../out/index.js'


describe('Overlapping layouts', () => {
	test('opposing stack insets allocate the padded content area and preserve drawing order', async () => {
		let scene = new PaintScene()
		let stack = new Stack()
		stack.width = 200
		stack.height = 100
		stack.padding = 10
		let background = new Image()
		let badge = new Circle(5)
		let position = {right: 3, top: 2}
		let title = new Text('abcdefgh')
		title.fontSize = 10
		title.lineHeight = 1
		title.measurer = text => ({width: text.length * 10})
		background.layout = {position: {left: 0, top: 0, right: 0, bottom: 0}}
		badge.layout = {position}
		title.layout = {position: {left: 10, right: 130, bottom: 5}}
		position.top = 50
		stack.append(background, badge, title)
		scene.mount(stack)
		await scene.untilRendered()
		expect(background.worldBox).toEqual({x: 10, y: 10, width: 180, height: 80})
		expect(badge.worldBox).toEqual({x: 177, y: 12, width: 10, height: 10})
		expect(title.worldBox).toEqual({x: 20, y: 65, width: 40, height: 20})
		expect(title.lines.map(line => line.text)).toEqual(['abcd', 'efgh'])
		expect(stack.children).toEqual([background, badge, title])
		stack.width = 220
		await scene.untilRendered()
		expect(background.layoutBox?.width).toBe(200)
		expect(badge.worldBox?.x).toBe(197)
		scene.dispose()
	})

	test('stack placement reuses the footprint measured for opposing edges', async () => {
		let scene = new PaintScene()
		let stack = new Stack()
		stack.width = 120
		stack.height = 60
		let rect = new Rect(10, 10)
		rect.layout = {position: {left: 10, right: 10, top: 5, bottom: 5}}
		stack.append(rect)
		scene.mount(stack)
		await scene.untilRendered()

		let measure = vi.spyOn(rect, 'measureFor')
		stack.invalidateArrangement()
		await scene.untilRendered()
		expect(measure).toHaveBeenCalledTimes(1)
		expect(rect.worldBox).toEqual({x: 10, y: 5, width: 100, height: 50})
		scene.dispose()
	})

	test('positioned children stay outside the anchor group and respect stretch limits', async () => {
		let stack = new Stack()
		let scene = new PaintScene()
		let area = new Rect(100, 60)
		let small = new Rect(10, 20)
		let overlay = new Column()
		overlay.layout = {position: {left: 2, right: 2, top: 0, bottom: 0}, maxWidth: 30}
		stack.align = Direction.Center
		stack.append(area, small, overlay)
		scene.mount(stack)
		await scene.untilRendered()
		expect(stack.layoutBox).toEqual({x: 0, y: 0, width: 100, height: 60})
		expect(small.layoutOffset).toEqual({x: 45, y: 20})
		expect(overlay.worldBox).toEqual({x: 2, y: 0, width: 30, height: 60})
		area.remove()
		await scene.untilRendered()
		expect(stack.layoutBox?.width).toBe(10)
		expect(overlay.worldBox?.width).toBe(6)
		scene.dispose()
	})

	test('different anchors measure their union and share one local point', async () => {
		let scene = new PaintScene()
		let stack = new Stack()
		let a = new Rect(20, 10)
		let b = new Rect(10, 5)
		a.layout = {anchor: Direction.BottomRight}
		b.layout = {anchor: Direction.TopLeft}
		stack.padding = 2
		stack.append(a, b)
		scene.mount(stack)
		await scene.untilRendered()
		expect(stack.layoutBox).toEqual({x: 0, y: 0, width: 34, height: 19})
		expect(stack.alignedAnchor).toEqual({x: 22, y: 12})
		expect(stack.intrinsicSizes).toEqual({minWidth: 34, maxWidth: 34, minHeight: 19, maxHeight: 19})
		expect(a.layoutOffset).toEqual({x: 2, y: 2})
		expect(b.layoutOffset).toEqual(stack.alignedAnchor)
		let point = {x: 5, y: 2}
		b.layout = {anchor: point}
		point.x = 9
		b.transform = Matrix.i().scaleSelf(2, 2)
		await scene.untilRendered()
		expect(b.layoutOffset).toEqual({x: 12, y: 8})
		scene.dispose()
	})

	test('Stack.align moves the combined bounds inside the padded frame', async () => {
		let scene = new PaintScene()
		let stack = new Stack()
		stack.width = 110
		stack.height = 70
		stack.padding = 5
		let a = new Rect(20, 10)
		let b = new Rect(10, 6)
		a.layout = {anchor: Direction.BottomRight}
		b.layout = {anchor: Direction.TopLeft}
		stack.append(a, b)
		scene.mount(stack)
		await scene.untilRendered()
		expect(stack.align).toBe(Direction.TopLeft)
		expect(stack.alignedAnchor).toEqual({x: 25, y: 15})

		stack.align = Direction.Center
		await scene.untilRendered()
		expect(stack.alignedAnchor).toEqual({x: 60, y: 37})
		expect(a.layoutOffset).toEqual({x: 40, y: 27})
		expect(b.layoutOffset).toEqual({x: 60, y: 37})
		expect(Object.isFrozen(stack.alignedAnchor)).toBe(true)
		stack.measureFor({minWidth: 200, minHeight: 150})
		expect(stack.alignedAnchor).toEqual({x: 60, y: 37})
		scene.dispose()
	})

	test('changing the default anchor resizes a mixed group and ignores post-placement shifts', async () => {
		let scene = new PaintScene()
		let stack = new Stack()
		let circle = new Circle(10)
		let label = new Rect(20, 8)
		label.layout = {anchor: Direction.TopLeft, margin: [1, 2], shift: {x: 3, y: 5}}
		stack.append(circle, label)
		scene.mount(stack)
		await scene.untilRendered()
		expect(stack.layoutBox).toEqual({x: 0, y: 0, width: 24, height: 21})
		expect(stack.alignedAnchor).toEqual({x: 2, y: 1})
		expect(circle.worldBox?.x).toBe(2)

		stack.align = Direction.BottomRight
		await scene.untilRendered()
		expect(stack.layoutBox).toEqual({x: 0, y: 0, width: 42, height: 29})
		expect(stack.alignedAnchor).toEqual({x: 20, y: 20})
		expect(circle.worldBox).toEqual({x: 0, y: 0, width: 20, height: 20})
		expect(label.worldBox).toEqual({x: 23, y: 25, width: 20, height: 8})
		expect(stack.localBox).toEqual({x: 0, y: 0, width: 43, height: 33})
		scene.dispose()
	})

	test('a single inset removes both natural dimensions and uses stack alignment on the free axis', async () => {
		let scene = new PaintScene()
		let stack = new Stack()
		stack.align = Direction.Center
		let body = new Rect(40, 20)
		let overlay = new Rect(80, 50)
		overlay.layout = {position: {right: 0}, anchor: Direction.BottomRight}
		stack.append(body, overlay)
		scene.mount(stack)
		await scene.untilRendered()
		expect(stack.layoutBox).toEqual({x: 0, y: 0, width: 40, height: 20})
		expect(stack.alignedAnchor).toEqual({x: 20, y: 10})
		expect(overlay.layoutOffset).toEqual({x: -40, y: -15})
		expect(stack.intrinsicSizes.minHeight).toBe(20)

		body.remove()
		await scene.untilRendered()
		expect(stack.layoutBox).toEqual({x: 0, y: 0, width: 0, height: 0})
		expect(stack.alignedAnchor).toEqual({x: 0, y: 0})
		overlay.layout = {anchor: Direction.BottomRight}
		await scene.untilRendered()
		expect(stack.layoutBox).toEqual({x: 0, y: 0, width: 80, height: 50})
		expect(stack.alignedAnchor).toEqual({x: 80, y: 50})
		scene.dispose()
	})

	test('anchoring uses the reflowed text footprint when a child has a width limit', async () => {
		let scene = new PaintScene()
		let stack = new Stack()
		let title = new Text('abcdefgh')
		title.fontSize = 10
		title.lineHeight = 1
		title.measurer = text => ({width: text.length * 10})
		title.layout = {maxWidth: 40, anchor: Direction.BottomLeft}
		let footer = new Rect(10, 5)
		stack.append(title, footer)
		scene.mount(stack)
		await scene.untilRendered()
		expect(stack.layoutBox).toEqual({x: 0, y: 0, width: 40, height: 25})
		expect(footer.layoutOffset.y).toBe(20)
		title.layout = {maxWidth: 20, anchor: Direction.BottomLeft}
		await scene.untilRendered()
		expect(footer.layoutOffset.y).toBe(40)
		expect(stack.layoutBox?.height).toBe(45)
		scene.dispose()
	})

	test('contain normalizes transformed origins and keeps relative displacements', async () => {
		let scene = new PaintScene()
		let contain = new Contain()
		let circle = new Circle(10)
		circle.cx = -20
		circle.cy = 10
		let rect = new Rect(50, 30)
		rect.transform = Matrix.i().translateSelf(5, 0)
		contain.padding = 8
		contain.append(circle, rect)
		scene.mount(contain)
		await scene.untilRendered()
		expect(contain.layoutBox).toEqual({x: 0, y: 0, width: 101, height: 46})
		expect(circle.layoutOffset).toEqual(rect.layoutOffset)
		expect(circle.worldBox?.x).toBe(8)
		expect(rect.worldBox?.x).toBe(43)

		rect.transform = Matrix.i().translateSelf(-50, 0)
		rect.layout = {margin: [0, 5]}
		await scene.untilRendered()
		expect(rect.worldBox?.x).toBe(13)
		expect(circle.worldBox?.x).toBe(33)
		expect(contain.layoutBox?.width).toBe(76)

		rect.layout = {fill: true}
		await scene.untilRendered()
		expect(contain.layoutBox?.width).toBe(36)
		expect(circle.worldBox?.x).toBe(8)
		scene.dispose()
	})

	test('opposing vertical edges determine automatic image width before right alignment', async () => {
		let scene = new PaintScene()
		let stack = new Stack()
		stack.width = 200
		stack.height = 80
		let image = new Image('photo', null, null, async () => {
			return {naturalWidth: 60, naturalHeight: 30} as HTMLImageElement
		})
		image.layout = {position: {right: 5, top: 10, bottom: 10}}
		stack.append(image)
		scene.mount(stack)
		await image.untilLoaded()
		await scene.untilRendered()
		expect(image.worldBox).toEqual({x: 75, y: 10, width: 120, height: 60})
		scene.dispose()
	})
})
