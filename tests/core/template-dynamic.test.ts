import './setup'
import {describe, expect, test, vi} from 'vitest'
import {MemoryRenderer, PaintComponent, PaintScene, Rect, Row, Stack, Text, paint} from 'lupos.paint'


/** A stateful node whose events and children belong to the calling template. */
class Panel extends PaintComponent<{select: (index: number) => void}> {

	/** Observed input, assigned before the first connection. */
	label = ''

	/** Local state must survive a same-constructor update. */
	state = 0

	protected override render() {
		return paint`<Row><Text>${this.label}</Text><slot /></Row>`
	}
}


/** A different constructor with the same input and event contract. */
class Alternate extends Panel {

	protected override render() {
		return paint`<Stack><slot /><Text>${this.label}</Text></Stack>`
	}
}


/** Exercise a dynamic tag with both projected children and an event. */
class DynamicHost extends PaintComponent {

	/** Current constructor. */
	panel: typeof Panel | typeof Alternate = Panel

	/** Both the dynamic node and its child depend on this value. */
	name = 'first'

	/** Record the current receiver and handler. */
	selected = vi.fn()

	/** Handle a selection in the lexical owner. */
	select(index: number) {
		this.selected(this.name, index)
	}

	protected override render() {
		return paint`
			<Text>before</Text>
			<${this.panel} .label=${this.name} @select=${this.select}>
				<Text>${this.name}</Text>
			</>
			<Text>after</Text>
		`
	}
}


/** Compare resetting, retaining and caching the same template site. */
class Keyed extends PaintComponent {

	/** Current identity and input. */
	id = 0
	label = 'A'

	protected override render() {
		return paint`
			<lu:keyed ${this.id}>
				<Panel .label=${this.label} /><Text>${this.id}</Text>
			</lu:keyed>
			<lu:keyed ${this.id} cache><Panel .label=${this.label} /></lu:keyed>
			<lu:cache>${this.id === 0 ? paint`<Panel .label=${this.label} />` : null}</lu:cache>
		`
	}
}


/** Track selector, case and body evaluation independently. */
class Choices extends PaintComponent {

	/** Active case and reactive case values. */
	value = 1
	second = 2
	label = 'two'

	/** Count the selector calls. */
	select = vi.fn((value: number) => value)

	/** Count only the later case checks. */
	check = vi.fn((value: number) => value)

	protected override render() {
		return paint`
			<Row>
				<lu:switch ${this.select(this.value)} cache>
					<lu:case ${1}><Panel .label="one" /></lu:case>
					<lu:case ${this.check(this.second)}><Text>${this.label}</Text></lu:case>
					<lu:default><Text>default</Text></lu:default>
				</lu:switch>
				<lu:switch ${this.value}>
					<lu:case ${1}><Panel /></lu:case>
				</lu:switch>
			</Row>
		`
	}
}


describe('Dynamic paint templates', () => {
	test('updates fields, transfers caller content and keeps listeners on their original targets', async () => {
		let left = new MemoryRenderer()
		let right = new MemoryRenderer()
		let scene = new PaintScene(left, right)
		let host = new DynamicHost()
		scene.mount(host)
		await scene.untilRendered()

		let [before, first, after] = host.children as readonly [Text, Panel, Text]
		let row = first.children[0] as Row
		let supplied = row.children[1] as Text
		first.state = 7
		host.name = 'second'
		await scene.untilRendered()
		expect(host.children[1] === first).toBe(true)
		expect(first.state).toBe(7)
		expect((row.children[0] as Text).text).toBe('second')
		expect(supplied.text).toBe('second')
		first.fire('select', 1)

		host.panel = Alternate
		host.name = 'third'
		await scene.untilRendered()
		let next = host.children[1] as Alternate
		expect(next).toBeInstanceOf(Alternate)
		expect(next.state).toBe(0)
		expect(first.attached).toBe(false)
		expect(next.label).toBe('third')
		expect(next.children[0]).toBeInstanceOf(Stack)
		expect((next.children[0] as Stack).children[0] === supplied).toBe(true)
		expect(supplied.text).toBe('third')
		expect(host.children[0] === before && host.children[2] === after).toBe(true)
		expect(left.items.includes(supplied) && right.items.includes(supplied)).toBe(true)

		scene.mount(first)
		await scene.untilRendered()
		first.fire('select', 2)
		next.fire('select', 3)
		expect(host.selected.mock.calls).toEqual([['second', 1], ['third', 2], ['third', 3]])
		scene.dispose()
	})

	test('a dynamic receiver without an outlet releases the previous layout content', async () => {
		class Entry extends PaintComponent {}
		class Hidden extends PaintComponent {

			/** Renders the receiver's own rectangle without placing the caller's content. */
			protected override render() {
				return paint`<Rect />`
			}
		}

		class View extends PaintComponent {

			/** The constructor that selects direct placement or a receiver with its own template. */
			type: typeof Row | typeof Hidden = Row

			protected override render() {
				return paint`<${this.type}><Entry /></>`
			}
		}

		let scene = new PaintScene()
		let view = new View()
		scene.mount(view)
		await scene.untilRendered()
		let entry = (view.firstChild as Row).firstChild as Entry
		expect(entry.connected).toBe(true)

		view.type = Hidden
		await scene.untilRendered()
		expect(entry.attached).toBe(false)
		expect(entry.connected).toBe(false)

		view.type = Row
		await scene.untilRendered()
		expect((view.firstChild as Row).firstChild).toBe(entry)
		expect(entry.connected).toBe(true)
		scene.dispose()
	})

	test('moves direct children between dynamic layouts and updates a dynamic text body', async () => {
		/** Use dynamic tags inside a static layout. */
		class View extends PaintComponent {

			/** Switch between transparent groups. */
			layoutClass: typeof Row | typeof Stack = Row

			/** Update the dynamic graphic without replacing it. */
			value = 4

			protected override render() {
				return paint`
					<Row>
						<${this.layoutClass}>
							<Rect .width=${this.value} .height=${5} />
							<${Text}>Value ${this.value}</>
						</>
					</Row>
				`
			}
		}

		let scene = new PaintScene()
		let host = new View()
		scene.mount(host)
		await scene.untilRendered()
		let outer = host.children[0] as Row
		let row = outer.children[0] as Row
		let [rect, label] = row.children as readonly [Rect, Text]
		expect(label.text).toBe('Value 4')
		host.layoutClass = Stack
		host.value = 8
		await scene.untilRendered()
		let stack = outer.children[0] as Stack
		expect(stack).toBeInstanceOf(Stack)
		expect(stack.children[0] === rect && stack.children[1] === label).toBe(true)
		expect(row.children).toHaveLength(0)
		expect(label.text).toBe('Value 8')
		expect(rect.width).toBe(8)
		scene.dispose()
	})

	test('resets an uncached keyed range and restores cached state with fresh inputs', async () => {
		let scene = new PaintScene()
		let host = new Keyed()
		scene.mount(host)
		await scene.untilRendered()
		let [original, text, cached, standalone] = host.children as readonly [Panel, Text, Panel, Panel]
		cached.state = 9
		host.label = 'B'
		await scene.untilRendered()
		expect(host.children[0] === original && original.label === 'B').toBe(true)
		host.id = 2
		await scene.untilRendered()
		expect(host.children).toHaveLength(3)
		expect(original.attached || text.attached || cached.attached || standalone.attached).toBe(false)
		expect((host.children[1] as Text).text).toBe('2')

		host.label = 'C'
		host.id = 0
		await scene.untilRendered()
		expect(host.children[0] === original).toBe(false)
		expect(host.children[2] === cached && host.children[3] === standalone).toBe(true)
		expect(cached.state).toBe(9)
		expect(cached.label).toBe('C')
		expect(standalone.label).toBe('C')
		scene.dispose()
	})

	test('evaluates the selector once, tracks active cases and caches by branch', async () => {
		let scene = new PaintScene()
		let host = new Choices()
		scene.mount(host)
		await scene.untilRendered()
		let row = host.children[0] as Row
		let [first, uncached] = row.children
		expect(host.select).toHaveBeenCalledTimes(1)
		expect(host.check).not.toHaveBeenCalled()
		host.second = 3
		host.label = 'third'
		await scene.untilRendered()
		expect(host.select).toHaveBeenCalledTimes(1)

		host.value = 3
		await scene.untilRendered()
		expect(host.select).toHaveBeenCalledTimes(2)
		expect(host.check).toHaveBeenCalledTimes(1)
		expect(row.children).toHaveLength(1)
		expect((row.children[0] as Text).text).toBe('third')
		host.second = 4
		await scene.untilRendered()
		expect((row.children[0] as Text).text).toBe('default')
		host.value = 1
		await scene.untilRendered()
		expect(row.children[0] === first).toBe(true)
		expect(row.children[1] === uncached).toBe(false)
		scene.dispose()
	})
})
