import './setup'
import {describe, expect, test, vi} from 'vitest'
import {PaintComponent, PaintMouseEvent, PaintWheelEvent, PaintScene, Rect, Text, paint, type PaintProps, type PaintPropsBinding} from 'lupos.paint'


/** A conditional binding retained across guard changes. */
class measure {

	/** Last value received from the template. */
	size = 0

	/** Record each update before publishing the instance. */
	update(size: number) {
		this.size = size
	}
}


/** A component with custom events and a nonempty default input. */
class Item extends PaintComponent<{select(id: number): void, open(id: number): void}> {

	/** The label before the first input assignment. */
	label = 'original'

	protected override render() {
		return paint`<Text>${this.label}</Text>`
	}
}


/** Exercise connection, activation and retention independently. */
class References extends PaintComponent {

	/** Direct assignment destinations. */
	rect: Rect | null = null
	current: measure | null = null

	/** Toggle only the binding. */
	active = false

	/** Record callback replacement and release. */
	values: (Item | null)[] = []

	/** Template method receiver must remain the owner. */
	record(item: Item | null) {
		this.values.push(item)
	}

	protected override render() {
		return paint`
			<Rect :ref=${this.rect} ?:measure=${this.active, 12} :ref.binding=${this.current} />
			<Item :ref=${this.record} />
		`
	}
}


/** A distinct constructor for testing replacement within a cached branch. */
class OtherItem extends Item {}


/** Keep a reference to the active dynamic tag only. */
class Cached extends PaintComponent {

	/** Toggle the retained branch and its constructor separately. */
	showItem = true
	type: typeof Item = Item

	/** Assignment and callback destinations. */
	item: Item | null = null
	first = vi.fn((_value: Rect | null) => {})
	second = vi.fn((_value: Rect | null) => {})

	protected override render() {
		return paint`
			<lu:if ${this.showItem} cache>
				<${this.type} :ref=${this.item} />
			</lu:if>
			<Rect :ref=${this.showItem ? this.first : this.second} />
		`
	}
}


/** One receiver for static and dynamic listeners. */
class Listeners extends PaintComponent {

	/** Active dynamic registration. */
	name: 'select' | 'open' = 'open'
	active = true
	alternate = false

	/** Observe payloads and recursion. */
	calls: number[] = []
	click = vi.fn((event: PaintMouseEvent) => event.target.fire('click', event))
	read = vi.fn(() => this.name)

	/** An unbound method should retain the component receiver. */
	record(id: number) {
		this.calls.push(id)
	}

	protected override render() {
		return paint`
			<Item
				@click.left.self.prevent.stop.once=${this.click}
				@select.once=${id => this.record(-id)}
				?:on=${this.active, this.read(), this.alternate ? (id: number) => this.record(id * 10) : this.record}
			/>
			<Item
				:on=${'open', id => this.record(id + 100), {once: true}}
				:on.once=${'wheel', event => this.record(event.deltaY), undefined, ['down']}
			/>
		`
	}
}


/** Exercise snapshot setters, explicit input precedence and reactive plain component fields. */
class Bags extends PaintComponent {

	/** In-place mutations should invalidate the template. */
	props: PaintProps<Rect> = {width: 10, height: 20}
	inputs: PaintProps<Item> = {label: 'initial'}

	/**
	 * The property binding exposed by the reference.
	 * Only the reference receives connection callbacks.
	 */
	binding: PaintPropsBinding<Item> | null = null
	active = true

	protected override render() {
		return paint`
			<Rect :props=${this.props} .width=${5} />
			<Rect .width=${6} :props=${this.props} />
			<Item ?:props=${this.active, this.inputs} :ref.binding=${this.binding} />
			<Text :props=${{text: 'ignored'}}>explicit</Text>
		`
	}
}


describe('Paint template bindings', () => {
	test('literal binding refs survive parent removal', async () => {
		class View extends PaintComponent {

			/**
			 * The last binding before the reference,
			 * even when an ordinary attribute separates them.
			 */
			current: measure | null = null

			protected override render() {
				return paint`<Rect :measure=${12} .width=${4} :ref.binding=${this.current} />`
			}
		}

		let scene = new PaintScene()
		let view = new View()
		scene.mount(view)
		await scene.untilRendered()
		expect(view.current).toBeInstanceOf(measure)
		expect(view.current?.size).toBe(12)

		let current = view.current
		view.remove()
		expect(view.current).toBe(current)
		scene.dispose()
	})

	test('refs release on deactivation and survive parent disconnection', async () => {
		let scene = new PaintScene()
		let view = new References()
		scene.mount(view)
		await scene.untilRendered()
		let [rect, item] = view.children
		expect(view.rect).toBe(rect)
		expect(view.current).toBeNull()
		expect(view.values).toEqual([item])

		view.active = true
		await scene.untilRendered()
		let first = view.current
		expect(first).toBeInstanceOf(measure)
		expect(first?.size).toBe(12)
		view.active = false
		await scene.untilRendered()
		expect(view.current).toBeNull()
		view.active = true
		await scene.untilRendered()
		expect(view.current).toBe(first)

		let current = view.current
		view.remove()
		expect(view.current).toBe(current)
		expect(view.rect).toBe(rect)
		expect(view.values).toEqual([item])

		scene.mount(view)
		await scene.untilRendered()
		expect(view.rect).toBe(rect)
		expect(view.current).toBe(current)
		expect(view.values).toEqual([item])
		scene.dispose()
	})

	test('cached and replaced nodes release old destinations before publishing new refs', async () => {
		let scene = new PaintScene()
		let view = new Cached()
		scene.mount(view)
		await scene.untilRendered()
		let item = view.item
		let rect = view.children[1]
		expect(item).toBeInstanceOf(Item)
		expect(view.first).toHaveBeenCalledWith(rect)
		view.showItem = false
		await scene.untilRendered()
		expect(view.item).toBeNull()
		expect(view.first).toHaveBeenLastCalledWith(null)
		expect(view.second).toHaveBeenLastCalledWith(rect)
		view.showItem = true
		await scene.untilRendered()
		expect(view.item).toBe(item)
		expect(view.second).toHaveBeenLastCalledWith(null)
		view.type = OtherItem
		await scene.untilRendered()
		expect(view.item).toBeInstanceOf(OtherItem)
		expect(view.item).not.toBe(item)
		let active = view.item
		scene.dispose()
		expect(view.item).toBe(active)
	})

	test('dynamic wheel modifiers filter direction and apply once after matching', async () => {
		let scene = new PaintScene()
		let view = new Listeners()
		scene.mount(view)
		await scene.untilRendered()
		let item = view.children[1] as Item
		for (let deltaY of [-1, 0, 2, 3]) {
			let original = {deltaY} as WheelEvent
			item.fire('wheel', new PaintWheelEvent({scene} as any, original, 'wheel', item, {} as any))
		}
		expect(view.calls).toEqual([2])
		scene.dispose()
	})

	test('filters before consuming once and prevents reentrant dispatch', async () => {
		let scene = new PaintScene()
		let view = new Listeners()
		scene.mount(view)
		await scene.untilRendered()
		let [item, other] = view.children as readonly [Item, Item]
		let original = {button: 2, preventDefault: vi.fn(), stopPropagation: vi.fn()} as unknown as MouseEvent
		let event = new PaintMouseEvent({scene} as any, original, 'click', item, {} as any)
		item.fire('click', event)
		original = {...original, button: 0}
		item.fire('click', new PaintMouseEvent({scene} as any, original, 'click', other, {} as any))
		expect(original.preventDefault).not.toHaveBeenCalled()
		event = new PaintMouseEvent({scene} as any, original, 'click', item, {} as any)
		item.fire('click', event)
		item.fire('click', event)
		expect(event.propagationStopped).toBe(true)
		expect(original.preventDefault).toHaveBeenCalledTimes(1)
		expect(view.click).toHaveBeenCalledTimes(1)
		scene.dispose()
	})

	test('dynamic names and guards update without rearming once handlers on reconnect', async () => {
		let scene = new PaintScene()
		let view = new Listeners()
		scene.mount(view)
		await scene.untilRendered()
		let [item, once] = view.children as readonly [Item, Item]
		item.fire('select', 1)
		item.fire('select', 2)
		item.fire('open', 3)
		once.fire('open', 4)
		view.name = 'select'
		await scene.untilRendered()
		item.fire('open', 5)
		item.fire('select', 6)
		view.alternate = true
		await scene.untilRendered()
		item.fire('select', 7)
		once.fire('open', 8)
		view.read.mockClear()
		view.active = false
		await scene.untilRendered()
		expect(view.read).not.toHaveBeenCalled()
		item.fire('select', 9)
		view.remove()
		once.fire('open', 10)
		scene.mount(view)
		await scene.untilRendered()
		item.fire('select', 11)
		once.fire('open', 12)
		expect(view.calls).toEqual([-1, 3, 104, 6, 70])
		scene.dispose()
	})

	test('explicit inputs win and omitted or disabled properties keep their values', async () => {
		let scene = new PaintScene()
		let view = new Bags()
		scene.mount(view)
		await scene.untilRendered()
		let [a, b, item, text] = view.children as readonly [Rect, Rect, Item, Text]
		let label = item.children[0] as Text
		expect([a.width, b.width, a.height, b.height]).toEqual([5, 6, 20, 20])
		expect(text.text).toBe('explicit')
		expect(label.text).toBe('initial')
		let binding = view.binding
		expect(binding).toBeTruthy()
		expect(binding).not.toHaveProperty('dispose')

		view.props.height = 30
		view.inputs.label = 'updated'
		await scene.untilRendered()
		expect(a.height).toBe(30)
		expect(label.text).toBe('updated')
		delete view.props.height
		view.active = false
		await scene.untilRendered()
		expect(b.height).toBe(30)
		expect(view.binding).toBeNull()
		expect(label.text).toBe('updated')
		view.inputs.label = 'enabled again'
		view.props = {width: 7, height: 40}
		view.active = true
		await scene.untilRendered()
		expect([a.width, b.width, a.height]).toEqual([5, 6, 40])
		expect(label.text).toBe('enabled again')
		expect(view.binding).toBe(binding)
		scene.dispose()
	})
})


/** Mix stable methods, a replaceable callback and conditional registration on one element. */
class GroupedListeners extends PaintComponent {

	/** Mutable render input unrelated to the listener group. */
	size = 10

	/** Toggle a second subscription without touching the static handlers. */
	active = false

	/** Record receiver identity and order. */
	calls: number[] = []

	/** A field assignment must remain reactive. */
	callback = (id: number) => this.calls.push(10 * id)

	/** The once handler recursively fires its own event. */
	recordOnce(id: number) {
		this.calls.push(-id)
		if (id === 1) {
			(this.children[0] as Item).fire('select', 99)
		}
	}

	/** Ordinary method with the original component as receiver. */
	record(id: number) {
		this.calls.push(id)
	}

	protected override render() {
		return paint`<Item @open=${this.record} @select.once=${this.recordOnce}
			?:on=${this.active, 'open', this.recordOnce} /><Item @open=${this.callback} /><Rect .width=${this.size} .height=${this.size} />`
	}
}


test('compiled dynamic and static listeners preserve order when their owner changes scenes', async () => {
	class View extends GroupedListeners {
		protected override render() {
			return paint`<Item :on=${'open', this.callback} @open=${this.record} />`
		}
	}

	let a = new PaintScene()
	let b = new PaintScene()
	let view = new View()
	a.mount(view)
	await a.untilRendered()
	let child = view.children[0] as Item
	child.fire('open', 1)
	view.remove()
	child.fire('open', 2)
	b.mount(view)
	child.fire('open', 3)
	expect(view.calls).toEqual([10, 1, 20, 2, 30, 3])
	a.dispose()
	b.dispose()
})


test('shares stable listeners while retaining once, callbacks, guards and connection lifetime', async () => {
	let scene = new PaintScene()
	let view = new GroupedListeners()
	scene.mount(view)
	await scene.untilRendered()
	let [item, dynamic, rect] = view.children as readonly [Item, Item, Rect]
	item.fire('select', 1)
	item.fire('open', 2)
	dynamic.fire('open', 3)
	view.size = 25
	view.active = true
	view.callback = id => view.calls.push(id * 100)
	await scene.untilRendered()
	expect([rect.width, rect.height]).toEqual([25, 25])
	item.fire('select', 4)
	item.fire('open', 5)
	dynamic.fire('open', 6)
	expect(view.calls).toEqual([-1, 2, 30, 5, -5, 600])

	view.active = false
	await scene.untilRendered()
	item.fire('open', 7)
	view.remove()
	item.fire('open', 8)
	scene.mount(view)
	await scene.untilRendered()
	item.fire('select', 9)
	expect(view.calls).toEqual([-1, 2, 30, 5, -5, 600, 7, 8])
	scene.dispose()
})
