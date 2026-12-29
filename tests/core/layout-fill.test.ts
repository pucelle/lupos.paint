import './setup'
import {Box, Direction, Matrix} from 'ff-kit'
import {describe, expect, test, vi} from 'vitest'
import {
	Circle, Column, Contain, Flex, Layout, MemoryRenderer, PaintComment, PaintComponent,
	PaintGroup, PaintScene, Polygon, Rect, Row, Stack, Text, paint,
} from 'lupos.paint'


/** Inscribe the content rectangle in a diamond with twice its width and height. */
class DiamondLayout extends Layout {

	/** The outline follows the frame independently of the label's intrinsic size. */
	readonly outline = new Polygon()

	constructor() {
		super()
		this.outline.layout = {fill: true}
		this.append(this.outline)
	}

	/** A constrained outer width leaves half as much space for wrapped content. */
	protected override measureContent(width: number | null) {
		let item = this.layoutChild(this.layoutChildren[0])
		let size = item.measure(width === null ? null : width / 2, null)
		return {width: size.width * 2, height: size.height * 2}
	}

	/** Place the child at the central half of the diamond. */
	protected override arrangeContent(box: Readonly<Box>) {
		let {width, height} = box
		this.outline.points = [
			{x: width / 2, y: 0},
			{x: width, y: height / 2},
			{x: width / 2, y: height},
			{x: 0, y: height / 2},
		]

		let item = this.layoutChild(this.layoutChildren[0])
		item.place(box.x + box.width / 4, box.y + box.height / 4, box.width / 2, box.height / 2)
	}
}


/** Deterministic ten-unit glyphs and line height. */
function makeTitle() {
	let title = new Text('abcdefgh')
	title.fontSize = 10
	title.lineHeight = 1
	title.measurer = text => ({width: text.length * 10})
	return title
}


describe('Filling layout children', () => {
	for (let Type of [Row, Column, Flex, Stack, Contain]) {
		test(Type.name + ' excludes fills from measurement and includes padding in their frame', async () => {
			let scene = new PaintScene()
			let layout = new Type()
			layout.padding = [2, 3, 4, 5]
			let body = new Rect(40, 20)
			layout.append(body)
			let sizes = layout.intrinsicSizes
			let back = new Rect(500, 400)
			let outline = new Rect()
			back.layout = {fill: true, grow: 1, position: {top: 10}}
			outline.layout = {fill: true, margin: -2}
			layout.insertBefore(back, body)
			layout.append(new PaintComment(), outline)
			if (layout instanceof Flex) {
				layout.gap = 10
			}

			scene.mount(layout)
			await scene.untilRendered()
			expect(layout.children).toEqual([back, body, outline])
			expect(layout.intrinsicSizes).toEqual(sizes)
			expect(layout.layoutBox).toEqual(new Box(0, 0, 48, 26))
			expect(body.worldBox).toEqual(new Box(5, 2, 40, 20))
			expect(back.worldBox).toEqual(layout.layoutBox)
			expect(outline.worldBox).toEqual(new Box(-2, -2, 52, 30))
			expect(layout.localBox).toEqual(outline.worldBox)
			expect(back.width).toBe(500)
			expect(back.height).toBe(400)
			scene.dispose()
		})
	}

	test('reflows text under a parent allocation and anchors the final union', async () => {
		let scene = new PaintScene()
		let column = new Column()
		let stack = new Stack()
		let title = makeTitle()
		let footer = new Rect(10, 5)
		let back = new Rect()
		back.layout = {fill: true}
		title.layout = {anchor: Direction.BottomLeft, margin: [0, 2]}
		stack.padding = [3, 5]
		column.width = 54
		stack.append(back, title, footer)
		column.append(stack)
		scene.mount(column)
		await scene.untilRendered()
		expect(title.lines.map(line => line.text)).toEqual(['abcd', 'efgh'])
		expect(footer.layoutOffset.y).toBe(23)
		expect(back.localBox).toEqual(new Box(0, 0, 54, 31))
		expect(column.layoutBox?.height).toBe(31)
		let path = back.getPath()
		stack.measureFor({maxWidth: 34})
		expect(back.getPath()).toBe(path)
		expect(stack.alignedAnchor.y).toBe(23)
		column.width = 34
		await scene.untilRendered()
		expect(footer.layoutOffset.y).toBe(43)
		expect(back.getPath().getBox()).toEqual(new Box(0, 0, 34, 51))
		expect(column.layoutBox?.height).toBe(51)
		column.width = 200
		await scene.untilRendered()
		expect(title.localBox?.width).toBe(80)
		expect(title.lines).toHaveLength(1)
		scene.dispose()
	})

	test('limits the frame independently of overflow, transforms and unsupported axes', async () => {
		let scene = new PaintScene()
		let stack = new Stack()
		stack.width = 80
		stack.height = 40
		let frame = new Rect()
		frame.rx = 100
		frame.transform = Matrix.i().scaleSelf(2, 1)
		frame.layout = {fill: true, margin: [2, 4], minHeight: 50, maxWidth: 60, shift: {x: 1, y: 2}}
		let fixed = new Circle(5)
		fixed.layout = {fill: true}
		stack.append(frame, fixed)
		scene.mount(stack)
		await scene.untilRendered()
		expect(frame.worldBox).toEqual(new Box(5, 4, 60, 50))
		expect(frame.cornerRadii).toEqual({rx: 15, ry: 25})
		expect(fixed.worldBox).toEqual(new Box(0, 0, 10, 10))
		frame.layout = {fill: true, margin: 60}
		await scene.untilRendered()
		expect(frame.actualWidth).toBe(0)
		expect(frame.actualHeight).toBe(0)
		scene.dispose()
	})

	test('a decoration changes without remeasuring its parent or leaving stale paths', async () => {
		let scene = new PaintScene(new MemoryRenderer())
		let row = new Row()
		let frame = new Rect(100, 50)
		let body = new Rect(40, 15)
		frame.layout = {fill: true}
		row.append(frame, body)
		scene.mount(row)
		await scene.untilRendered()
		let measure = vi.spyOn(row, '$measure')
		let arrange = vi.spyOn(row, '$arrange')
		let path = frame.getPath()
		frame.fill = 'red'
		await scene.untilRendered()
		expect(arrange).not.toHaveBeenCalled()
		frame.layout = {fill: true, margin: 2}
		await scene.untilRendered()
		expect(frame.getPath()).not.toBe(path)
		expect(frame.localBox).toEqual(new Box(0, 0, 36, 11))
		frame.width = 150
		await scene.untilRendered()
		expect(measure).not.toHaveBeenCalled()
		expect(frame.actualWidth).toBe(36)
		arrange.mockClear()
		body.width = 50
		await scene.untilRendered()
		expect(arrange).toHaveBeenCalledTimes(1)
		expect(frame.actualWidth).toBe(46)
		let plain = new PaintGroup()
		scene.mount(plain)
		plain.append(frame)
		await scene.untilRendered()
		expect(frame.getPath().getBox()).toEqual(new Box(0, 0, 150, 50))
		expect(row.layoutBox?.width).toBe(50)
		scene.dispose()
	})

	test('custom layouts can measure constrained children without including decorations', async () => {
		let scene = new PaintScene()
		let diamond = new DiamondLayout()
		let title = makeTitle()
		diamond.maxWidth = 80
		diamond.append(title)
		scene.mount(diamond)
		await scene.untilRendered()
		expect(diamond.outline.localBox).toEqual(new Box(0, 0, 80, 40))
		expect(title.worldBox).toEqual(new Box(20, 10, 40, 20))
		title.text = 'ab'
		await scene.untilRendered()
		expect(diamond.outline.localBox).toEqual(new Box(0, 0, 40, 20))
		expect(title.worldBox).toEqual(new Box(10, 5, 20, 10))
		scene.dispose()
	})

	test('removing the only ordinary child leaves a padding-only frame', async () => {
		let scene = new PaintScene()
		let stack = new Stack()
		let rect = new Rect(100, 50)
		let body = new Rect(40, 20)
		stack.padding = [2, 4]
		stack.append(body)
		scene.mount(stack)
		await scene.untilRendered()
		rect.layout = {fill: true}
		stack.append(rect)
		await scene.untilRendered()
		expect(rect.actualWidth).toBe(48)
		body.remove()
		await scene.untilRendered()
		expect(rect.localBox).toEqual(new Box(0, 0, 8, 4))
		rect.remove()
		expect(rect.actualWidth).toBe(100)
		expect(rect.getPath().getBox()?.height).toBe(50)
		scene.dispose()
	})

	test('compiled templates can toggle fill and restore authored dimensions', async () => {
		/** Change the role of a retained rectangle through a binding. */
		class Panel extends PaintComponent {
			/** Participate in measurement when disabled. */
			cover = true

			protected override render() {
				return paint`
					<Stack .padding=${5}>
						<Rect .layout=${{fill: this.cover}} .width=${100} .height=${50} />
						<Rect .width=${40} .height=${10} />
					</Stack>
				`
			}
		}

		let scene = new PaintScene()
		let panel = new Panel()
		scene.mount(panel)
		await scene.untilRendered()
		let stack = panel.children[0] as Stack
		let frame = stack.children[0] as Rect
		expect(frame.localBox).toEqual(new Box(0, 0, 50, 20))
		panel.cover = false
		await scene.untilRendered()
		expect(frame.localBox).toEqual(new Box(0, 0, 100, 50))
		expect(stack.layoutBox?.width).toBe(110)
		panel.cover = true
		await scene.untilRendered()
		expect(stack.children[0]).toBe(frame)
		expect(frame.actualWidth).toBe(50)
		scene.dispose()
	})
})
