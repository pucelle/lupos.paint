import './setup'
import {describe, expect, test, vi} from 'vitest'
import {MemoryRenderer, PaintComponent, PaintScene, Rect, Row, Text, paint} from 'lupos.paint'


/** State and connection counters distinguish reuse from replacement. */
class Entry extends PaintComponent<{select: (value: string) => void}> {

	/** Input supplied by a row or projection. */
	label = ''

	/** Local state survives moves and cached disconnections. */
	state = 0

	/** Detect unnecessary disconnects. */
	attachments = 0

	override onConnected() {
		this.attachments++
	}

	protected override render() {
		return paint`<Text>${this.label}</Text>`
	}
}


/** Verify inactive expressions do not run or subscribe. */
class Branches extends PaintComponent {

	/** First and second conditions. */
	first = true
	second = false

	/** Independent reads in the two branches. */
	title = 'A'
	other = 'B'

	/** Count parent renders independently of child updates. */
	updated = vi.fn()

	protected override onUpdated() {
		this.updated()
	}

	protected override render() {
		return paint`
			<lu:if ${this.first}>
				<Entry .label=${this.title} />
			</lu:if>
			<lu:elseif ${this.second}>
				<Text>${this.other}</Text>
				<Rect .width=${6} />
			</lu:elseif>
			<lu:else>
				<Text>empty</Text>
			</lu:else>
		`
	}
}


/** Row data used by the callback and inline forms. */
interface Item {

	/** Key independent of the object reference. */
	id: number

	/** Text displayed by each entry. */
	name: string
}


/** Inline loops may refer to their body parameter through the Lupos lexical scope. */
class Items extends PaintComponent {

	/** Observable input list. */
	items: Item[] = [{id: 1, name: 'A'}, {id: 2, name: 'B'}, {id: 3, name: 'C'}]

	/** Cached branch condition. */
	visibleList = true

	/** Detect owner invalidation when only an individual field changes. */
	updated = vi.fn()

	protected override onUpdated() {
		this.updated()
	}

	protected override render() {
		return paint`
			<Row .gap=${2}>
				<lu:if ${this.visibleList} cache>
					<lu:for ${item} of ${this.items} key="id">
						<Entry .label=${item.name} />
						<Text>${item.id}</Text>
					</lu:for>
				</lu:if>
				<Text>tail</Text>
			</Row>
		`
	}
}


/** A component with a default projection and lazy fallback. */
class Panel extends PaintComponent {

	/** This expression should only be read when the slot is empty. */
	fallback = 'fallback'

	/** Verify supplied content does not evaluate the fallback. */
	read = vi.fn()

	/** Write through an observed receiver, independent of the parent's child array type. */
	setFallback(value: string) {
		this.fallback = value
	}

	/** Evaluate fallback text inside the conditional scope. */
	getFallback() {
		this.read()
		return this.fallback
	}

	protected override render() {
		return paint`
			<Row .gap=${5}>
				<Text>header</Text>
				<slot><Text>${this.getFallback()}</Text></slot>
				<Text>footer</Text>
			</Row>
		`
	}
}


/** The event receiver and dependencies belong to this caller. */
class Host extends PaintComponent {

	/** Data supplied to a projected child. */
	label = 'A'

	/** Record the receiver of a projected callback. */
	selected = vi.fn()

	/** Handle an event from the projected subtree. */
	select(value: string) {
		this.selected(value)
	}

	protected override render() {
		return paint`
			<Panel>
				<Entry .label=${this.label} @select=${this.select} />
			</Panel>
			<Panel />
		`
	}
}


describe('Paint template controls', () => {
	test('tracks only selected branches and releases uncached components', async () => {
		let scene = new PaintScene()
		let view = new Branches()
		scene.mount(view)
		await scene.untilRendered()

		let entry = view.children[0] as Entry
		expect(entry.label).toBe('A')
		view.other = 'changed'
		view.second = true
		await scene.untilRendered()
		expect(view.updated).toHaveBeenCalledTimes(1)

		view.title = 'retained'
		await scene.untilRendered()
		expect(view.children[0]).toBe(entry)
		expect(entry.label).toBe('retained')

		view.first = false
		await scene.untilRendered()
		expect(entry.connected).toBe(false)
		expect(view.children).toHaveLength(2)
		expect((view.children[0] as Text).text).toBe('changed')
		view.second = false
		await scene.untilRendered()
		expect((view.children[0] as Text).text).toBe('empty')
		view.first = true
		await scene.untilRendered()
		expect(view.children[0]).not.toBe(entry)
		scene.dispose()
	})

	test('updates keyed multi-root rows, suspends cached content and preserves sparse siblings', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let view = new Items()
		scene.mount(view)
		await scene.untilRendered()

		let row = view.children[0] as Row
		let [a, one, b, , c, three, tail] = row.children as readonly [Entry, Text, Entry, Text, Entry, Text, Text]
		expect(row.children).toHaveLength(7)
		expect(a.label).toBe('A')
		a.state = 8
		view.items[0].name = 'edited'
		await scene.untilRendered()
		expect(a.label).toBe('edited')
		expect(view.updated).toHaveBeenCalledTimes(1)

		view.items = [{id: 3, name: 'new C'}, {id: 1, name: 'new A'}, {id: 4, name: 'D'}]
		await scene.untilRendered()
		expect(row.children[0] === c && row.children[1] === three).toBe(true)
		expect(row.children[2] === a && row.children[3] === one).toBe(true)
		expect(a.state).toBe(8)
		expect(c.label).toBe('new C')
		expect(b.connected).toBe(false)
		expect(a.attachments).toBe(1)
		expect(c.attachments).toBe(1)
		expect(row.children.at(-1)).toBe(tail)

		view.visibleList = false
		await scene.untilRendered()
		expect(row.children).toEqual([tail])
		expect(a.connected).toBe(false)
		let frames = renderer.frames.length
		view.items[1].name = 'hidden'
		await scene.untilRendered()
		expect(renderer.frames.length).toBe(frames)
		expect(a.label).toBe('new A')

		view.visibleList = true
		await scene.untilRendered()
		expect(row.children[2]).toBe(a)
		expect(a.label).toBe('hidden')
		expect(a.attachments).toBe(2)
		view.items.splice(0)
		await scene.untilRendered()
		expect(row.children).toEqual([tail])
		scene.dispose()
	})

	test('rejects duplicate explicit keys, recovers and snapshots mutated keys', async () => {
		let scene = new PaintScene()
		let view = new Items()
		scene.mount(view)
		await scene.untilRendered()
		let row = view.firstChild as Row
		let first = row.firstChild
		view.items[0].id = 2
		await expect(scene.untilRendered()).rejects.toThrow('Duplicate key')
		expect(row.firstChild).toBe(first)
		view.items[0].id = 10
		await scene.untilRendered()
		expect(row.firstChild).not.toBe(first)
		expect(first?.connected).toBe(false)
		scene.dispose()
	})

	test('projects caller-owned bindings and evaluates only the empty panel fallback', async () => {
		let scene = new PaintScene()
		let host = new Host()
		scene.mount(host)
		await scene.untilRendered()
		let [filled, empty] = host.children as readonly [Panel, Panel]
		let row = filled.firstChild as Row
		let other = empty.firstChild as Row
		let entry = row.children[1] as Entry
		expect(row.children).toHaveLength(3)
		expect(entry).toBeInstanceOf(Entry)
		expect(entry.parent).toBe(row)
		expect(filled.read).not.toHaveBeenCalled()
		expect((other.children[1] as Text).text).toBe('fallback')
		host.label = 'updated'
		empty.setFallback('new fallback')
		await scene.untilRendered()
		expect(row.children[1]).toBe(entry)
		expect(entry.label).toBe('updated')
		expect((other.children[1] as Text).text).toBe('new fallback')

		host.remove()
		scene.mount(host)
		await scene.untilRendered()
		entry.fire('select', 'selected')
		expect(host.selected).toHaveBeenCalledExactlyOnceWith('selected')
		scene.dispose()
	})
})


/** Callback syntax with a selector function and a changing dependency in the renderer. */
class CallbackList extends PaintComponent {

	/** Replace the record objects while retaining their selected identities. */
	rows: Item[] = [{id: 1, name: 'one'}, {id: 2, name: 'two'}]

	/** External read inside the repeated callback. */
	prefix = '#'

	protected override render() {
		return paint`
			<lu:for ${this.rows} key=${row => row.id}>
				${(row, index) => paint`<Entry .label=${this.prefix + index + row.name} />`}
			</lu:for>
			<Text>end</Text>
		`
	}
}


/** Nested control bodies capture each lexical item in its own tracker. */
class NestedList extends PaintComponent {

	/** Reorder by object identity while inner lists change independently. */
	groups = [{title: 'A', values: [1, 2]}, {title: 'B', values: [3]}]

	protected override render() {
		return paint`
			<lu:for ${group, index} of ${this.groups}>
				<Text>${index}.${group.title}</Text>
				<lu:for ${value} of ${group.values}>
					<lu:if ${value > 0}>
						<Text>${group.title}${value}</Text>
					</lu:if>
				</lu:for>
			</lu:for>
		`
	}
}


describe('Repeated fragments', () => {
	test('tracks callback captures and function keys, including after a remount', async () => {
		let scene = new PaintScene()
		let view = new CallbackList()
		scene.mount(view)
		await scene.untilRendered()
		let [one, two, tail] = view.children as readonly [Entry, Entry, Text]
		expect(one.label).toBe('#0one')
		view.rows = [{id: 2, name: 'second'}, {id: 1, name: 'first'}]
		await scene.untilRendered()
		expect(view.children[0] === two && view.children[1] === one).toBe(true)
		expect(one.label).toBe('#1first')

		view.prefix = '!'
		await scene.untilRendered()
		expect(two.label).toBe('!0second')
		view.rows[0].name = 'changed'
		await scene.untilRendered()
		expect(two.label).toBe('!0changed')
		view.rows[0].id = 7
		await scene.untilRendered()
		expect(view.children[0] === two).toBe(false)
		expect(two.connected).toBe(false)

		view.remove()
		view.rows.push({id: 3, name: 'new'})
		scene.mount(view)
		await scene.untilRendered()
		expect(view.children).toHaveLength(4)
		expect(view.children[1]).toBe(one)
		expect(view.children.at(-1)).toBe(tail)
		scene.dispose()
	})

	test('moves nested list roots with the outer identity and updates indices', async () => {
		let scene = new PaintScene()
		let view = new NestedList()
		scene.mount(view)
		await scene.untilRendered()

		let labels = () => view.children.map(node => (node as Text).text)
		expect(labels()).toEqual(['0.A', 'A1', 'A2', '1.B', 'B3'])
		let a = view.children[0]
		let b = view.children[3]
		view.groups[0].values.push(4, -1)
		await scene.untilRendered()
		expect(labels()).toEqual(['0.A', 'A1', 'A2', 'A4', '1.B', 'B3'])

		view.groups.reverse()
		await scene.untilRendered()
		expect(labels()).toEqual(['0.B', 'B3', '1.A', 'A1', 'A2', 'A4'])
		expect(view.children[0] === b && view.children[2] === a).toBe(true)

		view.groups[1].title = 'Z'
		await scene.untilRendered()
		expect(labels()).toEqual(['0.B', 'B3', '1.Z', 'Z1', 'Z2', 'Z4'])
		view.groups.shift()
		await scene.untilRendered()
		expect(labels()).toEqual(['0.Z', 'Z1', 'Z2', 'Z4'])
		expect(b.connected).toBe(false)
		scene.dispose()
	})

	test('uses fallback content in a standalone template with no component receiver', async () => {
		/** Module-level helpers can supply templates without a lexical component. */
		function content() {
			return paint`<slot><Text>standalone</Text></slot>`
		}

		/** Mount the returned fragment using the normal component update. */
		class Example extends PaintComponent {

			protected override render() {
				return content()
			}
		}

		let scene = new PaintScene()
		let example = new Example()
		scene.mount(example)
		await scene.untilRendered()
		expect(example.children).toHaveLength(1)
		expect((example.children[0] as Text).text).toBe('standalone')
		scene.dispose()
	})

	test('unused content stays unmounted, and projection follows a replacement wrapper', async () => {
		/** Own output with an optional outlet. */
		class Frame extends PaintComponent {

			/** Select a different template site. */
			mode = 0

			protected override render() {
				if (this.mode === 0) {
					return paint`<Text>closed</Text>`
				}
				else if (this.mode === 1) {
					return paint`<Row><slot /></Row>`
				}
				else {
					return paint`<slot />`
				}
			}

			/** Write to the observed mode. */
			open(mode: number) {
				this.mode = mode
			}
		}

		/** A slot may contribute several direct children. */
		class Example extends PaintComponent {

			/** Count creations to distinguish lazy supplied content from eager children. */
			connectedEntry = vi.fn()

			protected override render() {
				return paint`
					<Frame>
						<Entry @connected=${this.connectedEntry} />
						<Text>label</Text>
					</Frame>
				`
			}
		}

		let scene = new PaintScene()
		let example = new Example()
		scene.mount(example)
		await scene.untilRendered()
		expect(example.connectedEntry).not.toHaveBeenCalled()
		let frame = example.firstChild as Frame
		frame.open(1)
		await scene.untilRendered()
		let row = frame.firstChild as Row
		let first = row.children[0]
		expect(row.children).toHaveLength(2)
		expect(example.connectedEntry).toHaveBeenCalledTimes(1)
		frame.open(2)
		await scene.untilRendered()
		expect(frame.children[0] === first).toBe(true)
		expect(frame.children).toHaveLength(2)
		scene.dispose()
	})

	test('reclaims projected roots when switching back to a cached layout', async () => {
		/** Two alternative locations for the same caller-owned content. */
		class Switcher extends PaintComponent {

			/** Keep both wrappers, but only one mounted outlet. */
			first = true

			protected override render() {
				return paint`
					<lu:if ${this.first} cache>
						<Row .gap=${3}><slot /></Row>
					</lu:if>
					<lu:else>
						<Row .gap=${5}><slot /></Row>
					</lu:else>
				`
			}

			/** Select the other outlet. */
			toggle() {
				this.first = !this.first
			}
		}

		/** The caller supplies the same layout children to either wrapper. */
		class Example extends PaintComponent {

			protected override render() {
				return paint`
					<Switcher>
						<Rect .width=${10} .height=${4} />
						<Rect .width=${7} .height=${4} />
					</Switcher>
				`
			}
		}

		let scene = new PaintScene()
		let example = new Example()
		scene.mount(example)
		await scene.untilRendered()
		let view = example.children[0] as Switcher
		let row = view.children[0] as Row
		let first = row.children[0]
		expect(row.measuredBox?.width).toBe(20)

		view.toggle()
		await scene.untilRendered()
		expect(view.children[0].measuredBox?.width).toBe(22)
		expect(first.parent === view.children[0]).toBe(true)

		view.toggle()
		await scene.untilRendered()
		expect(view.children[0] === row).toBe(true)
		expect(row.children[0] === first).toBe(true)
		expect(row.measuredBox?.width).toBe(20)
		scene.dispose()
	})
})
