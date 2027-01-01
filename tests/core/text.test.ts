import './setup'
import {describe, expect, test, vi} from 'vitest'
import {MemoryRenderer, PaintDirty, PaintGroup, PaintScene, RichText, Text} from '../../out/index.js'
import {TextMeasurement, type TextFont} from '../../out/elements/helpers/font-text/index.js'


/** Give each grapheme a deterministic half-em advance. */
function metrics(text: string, font: TextFont) {
	let count = Array.from(new Intl.Segmenter().segment(text)).length
	return {width: count * font.fontSize / 2}
}


describe('Text layout', () => {
	test('cleans HTML, inherits inline styles and restores defaults across paragraphs', async () => {
		let scene = new PaintScene()
		let rich = new RichText('<div>  <b>A<i>B</i>C</b><!--x--><script>bad</script></div>'
			+ '<p><br></p><p><code>&lt;D&gt;</code><br>E &amp; F</p>')
		rich.measurer = metrics
		scene.mount(rich)
		await scene.untilRendered()

		expect(rich.lines.map(line => line.text)).toEqual(['ABC', '', '<D>', 'E & F'])
		expect(rich.lines[0].runs.map(run => run.fontStyle)).toEqual(['normal', 'italic', 'normal'])
		expect(rich.lines[0].runs.every(run => run.fontWeight === 'bold')).toBe(true)
		expect(rich.lines[2].runs[0].fontFamily).toBe('monospace')
		expect(rich.lines[3].runs[0].fontWeight).toBe('normal')
		scene.dispose()
	})

	test('resolves relative sizes and merges adjacent matching styles', async () => {
		let scene = new PaintScene()
		let rich = new RichText('<span style="font-size:2em;font-weight:600">'
			+ '<i style="font-size:75%">A</i><em style="font-size:75%">B</em></span>')
		rich.measurer = metrics
		rich.fontSize = 10
		scene.mount(rich)
		await scene.untilRendered()
		expect(rich.lines[0].runs).toHaveLength(1)
		expect(rich.lines[0].runs[0]).toMatchObject({text: 'AB', fontWeight: 600, fontSize: 15})
		rich.fontSize = 20
		await scene.untilRendered()
		expect(rich.lines[0].runs[0].fontSize).toBe(30)
		scene.dispose()
	})

	test('repeated tokens share advances and spacing while preserving each run and its paint', () => {
		let text = new Text()
		let measure = vi.fn((value: string) => ({width: value.length * 5}))
		text.measurer = measure
		text.letterSpacing = 2
		let runs = [
			{text: 'word word ', color: 'red'},
			{text: 'word', color: 'blue', underline: true},
			{text: 'word', letterSpacing: 1},
		]

		let segment = vi.spyOn(Intl.Segmenter.prototype, 'segment')
		try {
			let layout = new TextMeasurement(text, runs)
			let words = layout.lines[0].runs.filter(run => run.text === 'word')
			expect(measure).toHaveBeenCalledTimes(3)
			expect(segment).toHaveBeenCalledTimes(2)
			expect(words.map(run => run.x)).toEqual([0, 35, 70, 97])
			expect(words.map(run => run.width)).toEqual([26, 26, 26, 23])
			expect(words[0]).toMatchObject({color: 'red'})
			expect(words[2]).toMatchObject({color: 'blue', underline: true})
		}
		finally {
			segment.mockRestore()
		}
	})

	test('measurement respects every font field and expires after each layout', () => {
		let text = new Text()
		let measure = vi.fn(metrics)
		text.measurer = measure
		let runs = [
			{text: 'hi'},
			{text: 'hi', fontFamily: 'other:font'},
			{text: 'hi', fontSize: 30},
			{text: 'hi', fontStyle: 'italic' as const},
			{text: 'hi', fontWeight: 600},
			{text: 'hi', lineHeight: 3},
			{text: 'hi', letterSpacing: 1},
		]
		new TextMeasurement(text, runs)
		expect(measure).toHaveBeenCalledTimes(runs.length)

		measure.mockClear()
		new TextMeasurement(text, runs)
		expect(measure).toHaveBeenCalledTimes(runs.length)
	})

	test('intrinsic widths reuse whole graphemes across words and lines for each font', () => {
		let text = new Text()
		let measure = vi.fn(metrics)
		text.measurer = measure
		text.fontSize = 10
		text.letterSpacing = 3
		let layout = new TextMeasurement(text, [
			{text: 'a👩‍🚀a a👩‍🚀a\n'},
			{text: '👩‍🚀b a👩‍🚀a', color: 'red'},
			{text: 'a👩‍🚀a a👩‍🚀a', fontSize: 24},
		])

		measure.mockClear()
		expect(layout.getMinWidth()).toBe(12)
		expect(measure.mock.calls.map(([char, font]) => [char, font.fontSize])).toEqual([
			['a', 10], ['👩‍🚀', 10], ['b', 10], ['a', 24], ['👩‍🚀', 24],
		])
	})

	test('short labels skip token caching while longer labels reuse matching tokens', () => {
		let text = new Text()
		let measure = vi.fn(metrics)
		text.measurer = measure
		text.fontSize = 10

		let short = new TextMeasurement(text, [{text: 'abc abc'}])
		expect(measure).toHaveBeenCalledTimes(3)
		expect(short.blockWidth).toBe(35)

		measure.mockClear()
		let long = new TextMeasurement(text, [{text: 'abc abc abc abc'}])
		expect(measure).toHaveBeenCalledTimes(2)
		expect(long.blockWidth).toBe(75)
		expect(long.getMinWidth()).toBe(5)
		expect(measure).toHaveBeenCalledTimes(5)
	})

	test('plain text retains measured lines, explicit breaks, spacing and empty lines', async () => {
		let scene = new PaintScene()
		let text = new Text('one two\n\nabc')
		text.fontSize = 10
		text.lineHeight = 1
		text.measurer = metrics
		text.width = 20
		text.textAlign = 'center'
		scene.mount(text)
		await scene.untilRendered()
		expect(text.lines.map(line => line.text)).toEqual(['one', 'two', '', 'abc'])
		expect(text.lines[0].x).toBe(2.5)
		expect(text.lines[0].y).toBe(8)
		expect(text.localBox?.height).toBe(40)
		text.height = 20
		await scene.untilRendered()
		expect(text.truncated).toBe(true)
		expect(text.lines.map(line => line.text)).toEqual(['one', 'two…'])

		text.height = Infinity
		text.width = Infinity
		text.letterSpacing = 1
		text.text = 'abc'
		await scene.untilRendered()
		expect(text.localBox?.width).toBe(17)
		text.text = ''
		await scene.untilRendered()
		expect(text.localBox?.height).toBe(10)
		text.collapsible = true
		await scene.untilRendered()
		expect(text.localBox?.height).toBe(0)
		scene.dispose()
	})

	test('parent constraints reflow content without altering natural measurements', async () => {
		/** A layout supplies an allocation in its arrangement pass. */
		class Column extends PaintGroup {

			/** Constrain direct children to two short lines. */
			protected override arrange() {
				for (let child of this.children) {
					child.$setLayoutSize(15, 20)
				}
			}
		}

		let column = new Column()
		let text = new Text('abcdefghi')
		text.fontSize = 10
		text.lineHeight = 1
		text.measurer = metrics
		let scene = new PaintScene()
		column.append(text)
		scene.mount(column)
		await scene.untilRendered()
		expect(text.measuredBox?.width).toBe(45)
		expect(text.lines.map(line => line.text)).toEqual(['abc', 'de…'])
		expect(column.localBox).toEqual({x: 0, y: 0, width: 15, height: 20})
		scene.mount(text)
		await scene.untilRendered()
		expect(text.lines.map(line => line.text)).toEqual(['abcdefghi'])
		expect(text.localBox?.width).toBe(45)
		scene.dispose()
	})

	test('rich text shares a baseline and color edits skip measurement on both targets', async () => {
		let input = '<span style="font-size:10px">a</span><span style="font-size:20px;color:red">b</span>'
		let text = new RichText(input)
		let measure = vi.fn(metrics)
		text.measurer = measure
		text.lineHeight = 1
		let a = new MemoryRenderer()
		let b = new MemoryRenderer()
		let scene = new PaintScene([a, b])
		scene.mount(text)
		await scene.untilRendered()
		let line = text.lines[0]
		expect(line.y).toBe(16)
		expect(line.runs.map(run => run.x)).toEqual([0, 5])
		expect(line.runs[1].color).toBe('red')
		expect(text.localBox?.width).toBe(15)
		expect(text.localBox?.height).toBe(20)

		measure.mockClear()
		text.html = input
		expect(text.dirty).toBe(PaintDirty.None)
		text.color = 'blue'
		expect(text.dirty).toBe(PaintDirty.Style)
		await scene.untilRendered()
		expect(measure).not.toHaveBeenCalled()
		expect(a.frames).toHaveLength(2)
		expect(b.frames).toHaveLength(2)
		expect(text.html).toBe(input)
		input = input.replace('>a<', '>more<')
		text.html = input
		await scene.untilRendered()
		expect(text.localBox?.width).toBe(30)
		scene.dispose()
	})

	test('zero-width allocation hides content and releasing it restores the authored lines', async () => {
		let scene = new PaintScene()
		let text = new Text('abc')
		text.measurer = metrics
		text.$setLayoutSize(0, null)
		scene.mount(text)
		await scene.untilRendered()
		expect(text.lines).toHaveLength(0)
		expect(text.truncated).toBe(true)
		text.$setLayoutSize(null, null)
		await scene.untilRendered()
		expect(text.lines[0].text).toBe('abc')
		expect(text.truncated).toBe(false)
		scene.dispose()
	})

	test('long words preserve grapheme clusters and honor maxLines', async () => {
		let text = new Text('A👩‍🚀BCD')
		text.fontSize = 10
		text.measurer = metrics
		text.width = 10
		text.maxLines = 2
		let scene = new PaintScene()
		scene.mount(text)
		await scene.untilRendered()
		expect(text.lines.map(line => line.text)).toEqual(['A👩‍🚀', 'B…'])
		expect(text.truncated).toBe(true)
		scene.dispose()
	})
})

test('ellipsis preserves the space before a shortened word', async () => {
	let scene = new PaintScene()
	let text = new Text('I love paint')
	text.measurer = value => ({width: value.length})
	text.maxLines = 1
	text.ellipsis = true
	text.width = 6
	scene.mount(text)
	await scene.untilRendered()
	expect(text.lines[0].text).toBe('I lov…')
	expect(text.lines[0].width).toBe(6)

	text.width = 3
	await scene.untilRendered()
	expect(text.lines[0].text).toBe('I…')
	scene.dispose()
})
