import './setup'
import {describe, expect, test, vi} from 'vitest'
import {
	Column, Image, LayoutConstraints, MemoryRenderer, PaintDirty, PaintScene,
	Rect, RichText, Row, Text,
} from '../../out/index.js'
import type {TextFont} from '../../out/elements/helpers/font-text/index.js'


/** Ten-unit advances and twenty-unit line height by default. */
function metrics(value: string, font: TextFont) {
	let count = Array.from(new Intl.Segmenter().segment(value)).length
	return {width: count * font.fontSize / 2}
}


/** Predictable wrapping without a browser font. */
function block(value: string) {
	let text = new Text(value)
	text.fontSize = 20
	text.lineHeight = 1
	text.measurer = metrics
	return text
}


describe('Intrinsic sizing and dependent reflow', () => {
	test('widest grapheme and longest hard line ignore soft wraps and truncation', () => {
		let text = block('ABC\n👩‍🚀D')
		text.width = 11
		text.maxLines = 1
		text.letterSpacing = 2
		expect(text.intrinsicSizes).toEqual({minWidth: 10, maxWidth: 34, minHeight: 20, maxHeight: Infinity})
		let rich = new RichText('<span style="font-size:10px">AB</span><span style="font-size:24px">👩‍🚀</span>')
		rich.measurer = metrics
		expect(rich.intrinsicSizes.minWidth).toBe(12)
		expect(rich.intrinsicSizes.maxWidth).toBe(22)
		rich.html = '<span style="font-size:32px">字</span>'
		expect(rich.intrinsicSizes.minWidth).toBe(16)
	})

	test('speculative sizing preserves lines and dirty state, then reuses the selected measurement', async () => {
		let scene = new PaintScene()
		let text = block('ABCDE')
		let measure = vi.fn(metrics)
		text.measurer = measure
		scene.mount(text)
		await scene.untilRendered()
		let lines = text.lines
		expect(text.measureFor({maxWidth: 100})?.width).toBe(50)
		expect(text.measureFor({maxWidth: 30})?.height).toBe(40)
		expect(text.measureFor(LayoutConstraints.exact(20, null))?.height).toBe(60)
		expect(text.lines).toBe(lines)
		expect(text.dirty).toBe(PaintDirty.None)
		measure.mockClear()
		text.$setLayoutSize(20, null)
		await scene.untilRendered()
		expect(text.lines.map(line => line.text)).toEqual(['AB', 'CD', 'E'])
		expect(measure).not.toHaveBeenCalled()
		expect(text.measuredBox?.width).toBe(50)
		scene.dispose()
	})

	test('text reflows upward through a nested row before its footer is positioned', async () => {
		let a = new MemoryRenderer()
		let b = new MemoryRenderer()
		let scene = new PaintScene([a, b])
		let column = new Column()
		column.width = 300
		column.gap = 10
		let row = new Row()
		row.gap = 10
		let text = block('A'.repeat(80))
		let footer = new Rect(20, 30)
		row.append(new Rect(60, 60), text)
		column.append(new Rect(20, 40), row, footer)
		scene.mount(column)
		await scene.untilRendered()
		expect(text.layoutBox).toEqual({x: 0, y: 0, width: 230, height: 80})
		expect(footer.worldBox?.y).toBe(140)
		expect(column.layoutBox?.height).toBe(170)
		let measured = vi.spyOn(footer, '$measure')
		text.text = 'A'.repeat(120)
		await scene.untilRendered()
		expect(footer.worldBox?.y).toBe(180)
		expect(column.layoutBox?.height).toBe(210)
		expect(measured).not.toHaveBeenCalled()
		expect(a.frames).toHaveLength(2)
		expect(b.frames).toHaveLength(2)
		scene.dispose()
	})

	test('reversing the main axis reuses the measured slots', async () => {
		let scene = new PaintScene()
		let row = new Row()
		row.width = 100
		row.height = 40
		row.alignItems = 'stretch'
		let rect = new Rect(20, 10)
		row.append(rect)
		scene.mount(row)
		await scene.untilRendered()

		let measure = vi.spyOn(row, '$measure')
		row.direction = 'row-reverse'
		await scene.untilRendered()
		expect(measure).not.toHaveBeenCalled()
		expect(rect.worldBox).toEqual({x: 80, y: 0, width: 20, height: 40})

		row.direction = 'column-reverse'
		await scene.untilRendered()
		expect(rect.worldBox).toEqual({x: 0, y: 30, width: 100, height: 10})
		scene.dispose()
	})

	test('nested stretched rows bound text queries independently of depth', async () => {
		let scene = new PaintScene()
		let text = block('A'.repeat(60))
		let measure = vi.spyOn(text, 'measureFor')
		let outer = new Row()
		outer.width = 260
		outer.height = 180
		outer.alignItems = 'stretch'

		let parent = outer
		for (let i = 1; i < 16; i++) {
			let row = new Row()
			row.alignItems = 'stretch'
			parent.appendChild(row)
			parent = row
		}

		parent.appendChild(text)
		scene.mount(outer)
		await scene.untilRendered()
		expect(text.layoutBox).toEqual({x: 0, y: 0, width: 260, height: 180})
		expect(text.lines).toHaveLength(3)
		expect(measure.mock.calls.length).toBeLessThanOrEqual(8)

		measure.mockClear()
		text.text = 'B'.repeat(90)
		await scene.untilRendered()
		expect(text.lines).toHaveLength(4)
		expect(measure.mock.calls.length).toBeLessThanOrEqual(8)

		measure.mockClear()
		outer.height = null
		outer.width = 180
		await scene.untilRendered()
		expect(text.lines).toHaveLength(5)
		expect(outer.layoutBox?.height).toBe(100)
		expect(measure.mock.calls.length).toBeLessThanOrEqual(8)
		scene.dispose()
	})

	test('stretched height honors margins and limits without affecting aligned siblings', async () => {
		let scene = new PaintScene()
		let row = new Row()
		row.width = 200
		row.height = 100
		let stretched = new Rect(20, 10)
		stretched.layout = {alignSelf: 'stretch', margin: [5, 0], maxHeight: 60, basis: 30}
		let centered = new Rect(20, 20)
		centered.layout = {alignSelf: 'center'}
		row.append(stretched, centered)
		scene.mount(row)
		await scene.untilRendered()
		expect(stretched.worldBox).toEqual({x: 0, y: 5, width: 30, height: 60})
		expect(centered.worldBox?.y).toBe(40)

		row.height = 40
		await scene.untilRendered()
		expect(stretched.layoutBox?.height).toBe(30)
		expect(centered.worldBox?.y).toBe(10)

		row.height = null
		row.minHeight = 50
		await scene.untilRendered()
		expect(stretched.layoutBox?.height).toBe(40)
		expect(centered.worldBox?.y).toBe(15)
		scene.dispose()
	})

	test('automatic row height never becomes an input to the next width allocation', async () => {
		let scene = new PaintScene()
		let row = new Row()
		let icon = new Image('icon', null, null, async () => {
			return {naturalWidth: 20, naturalHeight: 20} as HTMLImageElement
		})
		icon.layout = {shrink: 0}
		icon.fit = 'contain'
		let text = block('ABCDEFGHIJKLMNOPQRST')
		text.layout = {grow: 1, shrink: 1}
		row.width = 120
		row.alignItems = 'stretch'
		row.append(icon, text)
		scene.mount(row)
		await icon.untilLoaded()
		await scene.untilRendered()
		expect(icon.layoutBox).toEqual({x: 0, y: 0, width: 20, height: 40})
		expect(icon.placement?.destination).toEqual({x: 0, y: 10, width: 20, height: 20})
		expect(text.lines).toHaveLength(2)
		expect(text.layoutBox?.width).toBe(100)
		text.text += 'U'
		await scene.untilRendered()
		expect(icon.layoutBox?.width).toBe(20)
		expect(row.layoutBox?.height).toBe(60)
		row.height = 60
		await scene.untilRendered()
		expect(icon.layoutBox?.width).toBe(60)
		expect(text.layoutBox?.width).toBe(60)
		row.height = null
		await scene.untilRendered()
		expect(icon.layoutBox?.width).toBe(20)
		scene.dispose()
	})

	test('explicit zero minimum can shrink below a grapheme', async () => {
		let scene = new PaintScene()
		let row = new Row()
		let text = block('AB')
		row.width = 0
		row.append(text)
		scene.mount(row)
		await scene.untilRendered()
		expect(text.localBox?.width).toBe(10)
		text.layout = {minWidth: 0}
		await scene.untilRendered()
		expect(text.localBox?.width).toBe(0)
		expect(text.truncated).toBe(true)
		scene.dispose()
	})

	test('an automatic column with a height limit redistributes already wrapped slots', async () => {
		let scene = new PaintScene()
		let column = new Column()
		column.width = 20
		column.maxHeight = 60
		let a = block('ABCDEFGH')
		let b = block('ABCD')
		column.append(a, b)
		scene.mount(column)
		await scene.untilRendered()
		expect(column.layoutBox?.height).toBe(60)
		expect(a.layoutBox?.height).toBe(40)
		expect(b.worldBox?.y).toBe(40)
		expect(b.layoutBox?.height).toBe(20)
		expect(a.truncated).toBe(true)
		scene.dispose()
	})

	test('integral shrink allocations preserve a line that fits exactly', async () => {
		let scene = new PaintScene()
		let row = new Row()
		let text = block('A'.repeat(17))
		row.width = 72
		row.gap = 2
		let icon = new Rect(20, 20)
		icon.layout = {shrink: 0}
		row.append(icon, text)
		scene.mount(row)
		await scene.untilRendered()
		expect(text.layoutBox?.width).toBe(50)
		expect(text.lines.map(line => line.text.length)).toEqual([5, 5, 5, 2])
		expect(row.layoutBox?.height).toBe(80)
		scene.dispose()
	})
})
