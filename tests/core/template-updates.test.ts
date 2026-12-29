import './setup'
import {describe, expect, test, vi} from 'vitest'
import {Column, PaintComponent, PaintGroup, PaintScene, PaintTemplate, PaintTemplateMaker, PaintTemplateResult, Rect, Row, Text, paint} from 'lupos.paint'


/** Snapshotting inputs and raw arrays may change without changing identity. */
class MutableView extends PaintComponent {

	/** Child layout instructions retained by the caller. */
	options = {grow: 1}

	/** Additional child nodes in source order. */
	items: Rect[] = []

	protected override render() {
		return paint`
			<Row>
				<Row .layout=${this.options} />
				${this.items}
			</Row>
		`
	}
}


/** A failing later setter should not corrupt the next value comparison. */
class Checked extends Rect {

	/** Reject negative input after the width setter has already run. */
	set check(value: number) {
		if (value < 0) {
			throw new Error('Invalid input')
		}
	}
}


/** Reuse the last successful values after an unsuccessful render. */
class RetryView extends PaintComponent {

	/** Applied to two independent setters. */
	value = 8

	protected override render() {
		return paint`<Checked .width=${this.value} .check=${this.value} />`
	}
}


describe('Template update ownership', () => {
	test('observes in-place layout and array changes on a retained child component', async () => {
		let scene = new PaintScene()
		let view = new MutableView()
		scene.mount(view)
		await scene.untilRendered()

		let row = view.firstChild as Row
		let child = row.firstChild as Row
		let snapshot = child.layout
		view.options.grow = 3
		await scene.untilRendered()
		expect(snapshot?.grow).toBe(1)
		expect(child.layout?.grow).toBe(3)

		let bar = new Rect(4, 2)
		view.items.push(bar)
		await scene.untilRendered()
		expect(row.children).toEqual([child, bar])
		scene.dispose()
	})

	test('reflows a retained text graphic before positioning the footer', async () => {
		/** Fixed-width characters let this test run without a browser canvas. */
		class Paragraph extends PaintComponent {

			/** Input wrapped by the inner row. */
			label = 'AB'

			/** Match the renderer-independent sizing fixtures. */
			measureText(value: string) {
				return {width: value.length * 10}
			}

			protected override render() {
				return paint`
					<Column .width=${30}>
						<Row>
							<Text .fontSize=${20} .lineHeight=${1} .measurer=${this.measureText}>
								${this.label}
							</Text>
						</Row>
						<Rect .width=${10} .height=${10} />
					</Column>
				`
			}
		}

		let scene = new PaintScene()
		let view = new Paragraph()
		scene.mount(view)
		await scene.untilRendered()
		let column = view.firstChild as Column
		let row = column.firstChild as Row
		let text = row.firstChild as Text
		let footer = column.children[1]
		expect(footer.layoutOffset.y).toBe(20)

		view.label = 'ABCDEFG'
		await scene.untilRendered()
		expect(row.firstChild).toBe(text)
		expect(text.lines.map(line => line.text)).toEqual(['ABC', 'DEF', 'G'])
		expect(footer.layoutOffset.y).toBe(60)
		scene.dispose()
	})

	test('restores earlier properties on retry after a later setter throws', async () => {
		let scene = new PaintScene()
		let view = new RetryView()
		scene.mount(view)
		await scene.untilRendered()

		let child = view.firstChild as Checked
		view.value = -1
		await expect(scene.untilRendered()).rejects.toThrow('Invalid input')
		view.value = 8
		await scene.untilRendered()
		expect(view.firstChild).toBe(child)
		expect(child.width).toBe(8)
		scene.dispose()
	})

	test('keeps the committed row and its ref connected when a replacement setter throws', async () => {

		/** Each value identifies a different row. */
		class List extends PaintComponent {
			values = [1]
			row: Checked | null = null

			protected override render() {
				return paint`
					<lu:for ${value} of ${this.values}>
						<Checked .check=${value} :ref=${this.row} />
					</lu:for>
				`
			}
		}

		let scene = new PaintScene()
		let view = new List()
		scene.mount(view)
		await scene.untilRendered()
		let first = view.row
		expect(first).toBeInstanceOf(Checked)

		view.values = [-1]
		await expect(scene.untilRendered()).rejects.toThrow('Invalid input')
		expect(view.row).toBe(first)

		view.values = [1]
		await scene.untilRendered()
		expect(view.firstChild).toBe(first)
		expect(view.row).toBe(first)

		view.values = []
		await scene.untilRendered()
		expect(view.row).toBeNull()
		scene.dispose()
	})

	test('moves the complete instance without disconnecting either root', async () => {
		let scene = new PaintScene()
		let first = new PaintGroup()
		let second = new PaintGroup()
		let before = new Text()
		second.append(before)
		scene.mount(first)
		scene.mount(second)
		let a = new Rect()
		let b = new Text()
		let maker = new PaintTemplateMaker(() => ({roots: [a, b]}))
		let template = new PaintTemplate(new PaintTemplateResult(maker, [], null))
		template.insertNodesBefore(first, null)
		await scene.untilRendered()

		let disconnect = vi.spyOn(a, '$disconnect')
		template.moveNodesBefore(second, before)
		await scene.untilRendered()
		expect(first.children).toEqual([])
		expect(second.children).toEqual([a, b, before])
		expect(disconnect).not.toHaveBeenCalled()

		template.recycleNodes()
		expect(second.children).toEqual([before])
		expect(disconnect).toHaveBeenCalledOnce()
		template.moveBefore(first, null)
		await scene.untilRendered()
		expect(first.children).toEqual([a, b])
		scene.dispose()
	})
})
