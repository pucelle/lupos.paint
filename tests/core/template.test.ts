import './setup'
import {describe, expect, test, vi} from 'vitest'
import {MemoryRenderer, PaintComponent, PaintScene, Rect as Bar, Row, Text, paint as draw} from 'lupos.paint'


/** An observed child field and a strongly typed custom event. */
class Badge extends PaintComponent<{select: (id: number) => void}> {

	/** Value supplied by the outer template. */
	label = ''

	/** Inputs must already be assigned when the child connects. */
	createdWith = ''

	override onCreated() {
		this.createdWith = this.label
	}

	protected override render() {
		return draw`<Text .color="green">Hello ${this.label}!</Text>`
	}
}


/** Exercise compiled properties, layout, nested updates and reconnects. */
class Dashboard extends PaintComponent {

	/** Inputs read while the component is tracked. */
	count = 2
	name = 'Ada'
	alternate = false

	/** Record listener receivers and connection counts. */
	calls: number[] = []

	/** Methods need the original owner, even on a retained child. */
	select(id: number) {
		this.calls.push(id)
	}

	/** Replacement for the first callback. */
	other(id: number) {
		this.calls.push(-id)
	}

	protected override render() {
		return draw`
			<Row .gap=${8}>
				<Bar .width=${this.count * 10} .height=${5} .fill="red" />
				<Badge
					.label=${this.name}
					.layout=${{grow: 1}}
					@connected=${() => this.select(0)}
					@select=${this.alternate ? this.other : this.select}
				/>
				Count: ${this.count}!
			</>
		`
	}
}


describe('Compiled paint templates', () => {
	test('retains graphics and updates observed child inputs before both renderers present', async () => {
		let first = new MemoryRenderer()
		let second = new MemoryRenderer()
		let scene = new PaintScene(first, second)
		let view = new Dashboard()
		scene.mount(view)
		await scene.untilRendered()

		let row = view.children[0] as Row
		let [bar, badge, count] = row.children as readonly [Bar, Badge, Text]
		let label = badge.children[0] as Text
		expect(row).toBeInstanceOf(Row)
		expect(row.gap).toBe(8)
		expect(bar.width).toBe(20)
		expect(bar.fill).toBe('red')
		expect(badge.createdWith).toBe('Ada')
		expect(badge.layout).toEqual({grow: 1})
		expect(label.text).toBe('Hello Ada!')
		expect(count.text).toBe('Count: 2!')
		expect(first.items).toEqual([bar, label, count])
		expect(second.items).toEqual(first.items)

		let replace = vi.spyOn(view, 'replaceChildren')
		view.count = 4
		view.name = 'Grace'
		await scene.untilRendered()
		expect(replace).not.toHaveBeenCalled()
		expect(view.children[0]).toBe(row)
		expect(row.children[0]).toBe(bar)
		expect(row.children[1]).toBe(badge)
		expect(badge.children[0]).toBe(label)
		expect(bar.width).toBe(40)
		expect(label.text).toBe('Hello Grace!')
		expect(count.text).toBe('Count: 4!')
		expect(second.frames).toEqual(first.frames)

		let frames = first.frames.length
		view.willUpdate()
		await scene.untilRendered()
		expect(first.frames).toHaveLength(frames)
		scene.dispose()
	})

	test('updates a handler in place and reconnects once before connected fires', async () => {
		let scene = new PaintScene()
		let view = new Dashboard()
		scene.mount(view)
		await scene.untilRendered()

		let row = view.children[0] as Row
		let badge = row.children[1] as Badge
		badge.fire('select', 1)
		view.alternate = true
		await scene.untilRendered()
		badge.fire('select', 2)

		view.remove()
		badge.fire('select', 3)
		scene.mount(view)
		await scene.untilRendered()
		expect(row.children[1]).toBe(badge)
		badge.fire('select', 4)
		expect(view.calls).toEqual([0, 1, -2, 0, -4])
		scene.dispose()
	})
})
