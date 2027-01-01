import './setup'
import {describe, expect, test, vi} from 'vitest'
import {type Binding, type Disposable, type Part, PartPositionType, UpdateQueue, SlotContentType, getIncrementalId} from 'lupos'
import {PaintComponent, PaintGroup, PaintProjectionSource, PaintScene, PaintTemplateMaker, PaintCompiledTemplateResult, PaintTemplateSlot, Rect, Row, Text, paint} from 'lupos.paint'


/** A distinct fallback for each physical outlet. */
class Panel extends PaintComponent {

	/** Count only evaluated fallback expressions. */
	fallback = vi.fn(() => 'empty')

	protected override render() {
		return paint`
			<Row>
				<slot name="title"><Text>${this.fallback()}</Text></slot>
				<slot><Text>body</Text></slot>
				<slot name="footer"><Text>footer</Text></slot>
			</Row>
		`
	}
}


/** Retarget a named slot while keeping caller-owned children. */
class ReversePanel extends PaintComponent {

	protected override render() {
		return paint`<slot /><slot name="title" />`
	}
}


/** Exercise lexical caller context, repeated names and ordered evaluation. */
class Caller extends PaintComponent {

	/** The dynamic constructor can choose either outlet order. */
	type: typeof Panel | typeof ReversePanel = Panel

	/** Last written label. */
	title = 'A'

	/** Values are evaluated in source order before distribution. */
	read = vi.fn((label: string) => label)

	protected override render() {
		return paint`
			<${this.type}>
				<Text slot="title">${this.read(this.title)}</Text>
				<Text>${this.read('middle')}</Text>
				<Text slot="title">${this.read('B')}</Text>
			</>
		`
	}
}


/** Exercise both conditional and ordinary bindings in the same scene. */
class BoundView extends PaintComponent {

	/** Changing the guard must not evaluate the inactive argument. */
	active = false

	/** Input read by the binding when enabled. */
	size = 10

	/** Keep callback traces independent of dependency tracking. */
	read = vi.fn((value: number) => value)
	log = vi.fn()

	protected override render() {
		return paint`
			<Rect ?:resize=${this.active, this.read(this.size)} />
			<Rect :resize=${this.size} />
		`
	}
}


/** A custom binding with a typed target, receiver and argument. */
class resize implements Binding<[number]>, Part, Disposable {

	/** Constructor arguments should belong to the same template instance. */
	private element: Rect
	private owner: BoundView

	constructor(element: Rect, owner: BoundView) {
		this.element = element
		this.owner = owner
		this.owner.log('created', element)
	}

	/** Apply input before connecting. */
	update(value: number) {
		this.element.width = value
		this.owner.log('update', this.element)
	}

	/** Start the connection. */
	afterConnectCallback() {
		this.owner.log('connect', this.element)
	}

	/** Pause the connection. */
	beforeDisconnectCallback() {
		this.owner.log('disconnect', this.element)
	}

	/** End the lifetime of a discarded instance. */
	dispose() {
		this.owner.log('dispose', this.element)
	}
}


/** Read the visible children without template anchors. */
function labels(group: PaintGroup) {
	return group.children.map(child => (child as Text).text)
}


describe('Specialized content', () => {
	test('skips unchanged scalars and nodes and tracks in-place array edits through null', async () => {
		/** Keep all interpolation sites in one parent. */
		class Content extends PaintComponent {

			/** Nullable scalar, node and list inputs. */
			label: string | null = 'old'
			node: Rect | null = new Rect()
			list: Rect[] | null = null
			count = 0

			protected override render() {
				return paint`<Row>${this.label}${this.node}${this.list}<Text>${this.count}</Text></Row>`
			}
		}

		let scene = new PaintScene()
		let view = new Content()
		scene.mount(view)
		await scene.untilRendered()
		let row = view.children[0] as Row
		let label = row.children[0] as Text
		let update = vi.spyOn(PaintTemplateSlot.prototype, 'update')
		try {
			view.count++
			await scene.untilRendered()
			let types = update.mock.contexts.map(slot => (slot as PaintTemplateSlot).knownContentType)
			expect(types).not.toContain(SlotContentType.Text)
			expect(types).not.toContain(SlotContentType.Node)
			expect(types).toContain(SlotContentType.NodeList)
			view.label = 'new'
			view.list = []
			await scene.untilRendered()
			expect(label.text).toBe('new')
			let extra = new Rect()
			view.list.push(extra)
			await scene.untilRendered()
			expect(row.children[2]).toBe(extra)
			view.label = null
			view.node = null
			view.list = null
			await scene.untilRendered()
			expect(labels(row)).toEqual(['1'])
			view.label = 'back'
			await scene.untilRendered()
			expect(labels(row)).toEqual(['back', '1'])
		}
		finally {
			update.mockRestore()
			scene.dispose()
		}
	})

	test('a positional list retains compatible templates and replaces changed or removed roots', () => {
		let group = new PaintGroup()
		let slot = new PaintTemplateSlot(group, null, SlotContentType.TemplateResultList)
		let make = (name: string) => paint`<Text>${name}</Text>`
		let values = [make('A'), make('B')]
		slot.update(values)
		let [a, b] = group.children
		values[0] = make('C')
		values.push(make('D'))
		slot.update(values)
		expect(labels(group)).toEqual(['C', 'B', 'D'])
		expect(group.children[0]).toBe(a)
		values.splice(1, 2, paint`<Rect />`)
		slot.update(values)
		expect(group.children[1]).toBeInstanceOf(Rect)
		expect(b.parent).toBeNull()
		slot.update(null)
		expect(group.children).toHaveLength(0)
		slot.update([make('E')])
		expect(labels(group)).toEqual(['E'])
	})
})


describe('Named projection and custom bindings', () => {
	test('retains default content across named updates and defers unused names', () => {
		let panel = new Panel()
		let source = new PaintProjectionSource(panel)
		let make = (value: number) => paint`<Rect .width=${value} />`
		let unused = make(5)
		let init = vi.spyOn(unused.maker, 'make')

		try {
			source.update([['title', unused]])
			expect(source.has('title')).toBe(true)
			expect(source.has('')).toBe(false)
			expect(init).not.toHaveBeenCalled()

			source.update(make(10))
			let body = source.resolve()![0] as Rect
			expect(source.resolve('title')).toBeUndefined()

			source.update([['title', make(20)], ['', make(30)], ['title', make(40)]])
			let titles = source.resolve('title')! as Rect[]
			expect(titles.map(rect => rect.width)).toEqual([20, 40])
			expect(source.resolve('title')).toBe(titles)
			expect(source.resolve()![0]).toBe(body)
			expect(body.width).toBe(30)

			source.update(make(50))
			expect(source.has('title')).toBe(false)
			expect(source.resolve('title')).toBeUndefined()
			expect(source.resolve()![0]).toBe(body)
			expect(body.width).toBe(50)
		}
		finally {
			init.mockRestore()
			source.dispose()
		}

		expect(panel.$projection).toBeNull()
	})

	/** Creates content that records when its parts connect and disconnect. */
	function makeLoggedContent(log: string[], name: string) {
		let part = {
			afterConnectCallback() {
				log.push('connect ' + name)
			},
			beforeDisconnectCallback() {
				log.push('release ' + name)
			},
			dispose() {},
		}

		let maker = new PaintTemplateMaker(() => ({
			roots: [new Rect()],
			parts: [part, PartPositionType.DirectChildNode],
		}))
		return new PaintCompiledTemplateResult(maker, [], null)
	}

	test('connects named children in receiver order and ignores a stale outlet during transfer', () => {
		let panel = new Panel()
		let source = new PaintProjectionSource(panel)
		let body = new PaintTemplateSlot()
		let title = new PaintTemplateSlot()
		let replacement = new PaintTemplateSlot()
		let log: string[] = []

		source.update([
			['title', makeLoggedContent(log, 'title')],
			['', makeLoggedContent(log, 'body')],
		])
		body.project(panel, null)
		title.project(panel, null, 'title')
		body.afterConnectCallback(0)
		title.afterConnectCallback(0)
		expect(log).toEqual([])

		source.afterConnectCallback(0)
		replacement.project(panel, null)
		replacement.afterConnectCallback(0)
		body.beforeDisconnectCallback(0)
		expect(replacement.range.firstNode).toBe(body.range.firstNode)
		expect(log).toEqual(['connect body', 'connect title'])

		source.beforeDisconnectCallback(0)
		expect(log.slice(2)).toEqual(['release body', 'release title'])

		source.afterConnectCallback(0)
		expect(log.slice(4)).toEqual(['connect body', 'connect title'])
		replacement.beforeDisconnectCallback(0)
		title.beforeDisconnectCallback(0)
		source.beforeDisconnectCallback(0)
		expect(log.slice(6)).toEqual(['release body', 'release title'])

		body.dispose()
		title.dispose()
		replacement.dispose()
		source.dispose()
	})

	test('releases the current projection when a connected outlet switches to fallback', () => {
		let panel = new Panel()
		let source = new PaintProjectionSource(panel)
		let outlet = new PaintTemplateSlot()
		let log: string[] = []

		source.update([['title', makeLoggedContent(log, 'title')]])
		source.afterConnectCallback(0)
		outlet.project(panel, null, 'title')
		outlet.afterConnectCallback(0)
		source.update([])
		outlet.project(panel, makeLoggedContent(log, 'fallback'), 'title')
		outlet.beforeDisconnectCallback(0)
		source.beforeDisconnectCallback(0)
		expect(log).toEqual(['connect title', 'release title', 'connect fallback', 'release fallback'])

		outlet.dispose()
		source.dispose()
	})

	test('interleaved names preserve evaluation, lazy fallback and identity across constructors', async () => {
		let scene = new PaintScene()
		let caller = new Caller()
		scene.mount(caller)
		await scene.untilRendered()
		let panel = caller.children[0] as Panel
		let row = panel.children[0] as Row
		let [first, second, body] = row.children
		expect(caller.read.mock.calls.flat()).toEqual(['A', 'middle', 'B'])
		expect(labels(row)).toEqual(['A', 'B', 'middle', 'footer'])
		expect(panel.fallback).not.toHaveBeenCalled()
		caller.title = 'changed'
		caller.type = ReversePanel
		await scene.untilRendered()
		let reverse = caller.children[0] as ReversePanel
		expect(labels(reverse)).toEqual(['middle', 'changed', 'B'])
		expect(reverse.children[0]).toBe(body)
		expect(reverse.children[1]).toBe(first)
		expect(reverse.children[2]).toBe(second)
		scene.dispose()
	})

	test('a static named child does not suppress the default or a different named fallback', async () => {
		/** Supply only footer content. */
		class Standalone extends PaintComponent {
			protected override render() {
				return paint`<Panel><Text slot="footer">provided</Text></Panel>`
			}
		}

		let scene = new PaintScene()
		let caller = new Standalone()
		scene.mount(caller)
		await scene.untilRendered()
		let panel = caller.children[0] as Panel
		expect(labels(panel.children[0] as Row)).toEqual(['empty', 'body', 'provided'])
		expect(panel.fallback).toHaveBeenCalledTimes(1)
		scene.dispose()
	})

	test('an update-only binding sees earlier writes and reuses its instance across updates', async () => {
		let created = vi.fn()
		let updated = vi.fn()

		/** Observe constructor order and argument forwarding independently of scene changes. */
		class widthLog implements Binding<[number, number]> {
			constructor(target: Rect) {
				created(target.width)
			}

			update(width: number, height: number) {
				updated(width, height)
			}
		}

		/** Apply a property and the binding from the same tracked input. */
		class View extends PaintComponent {
			size = 12

			protected override render() {
				return paint`<Rect .width=${this.size} :widthLog=${this.size, this.size + 1} />`
			}
		}

		let scene = new PaintScene()
		let view = new View()
		scene.mount(view)
		await scene.untilRendered()
		view.size = 16
		await scene.untilRendered()
		expect(created).toHaveBeenCalledExactlyOnceWith(12)
		expect(updated.mock.calls).toEqual([[12, 13], [16, 17]])
		scene.dispose()
	})

	test('a conditional binding guards its tracked reads and can accept several arguments', async () => {
		/** Set two properties from one binding. */
		class dimensions {

			/** Physical element, retained independently of its constructor expression. */
			private target: Rect

			constructor(target: Rect) {
				this.target = target
			}

			/** Apply both parameters. */
			update(width: number, height: number) {
				this.target.width = width
				this.target.height = height
			}
		}

		/** Accesses inside the conditional arguments require the narrowed receiver. */
		class Sized extends PaintComponent {

			/** A null size disables both reads. */
			size: {width: number, height: number} | null = null

			protected override render() {
				return paint`<Rect ?:dimensions=${this.size, this.size.width, this.size.height} />`
			}
		}

		let scene = new PaintScene()
		let view = new Sized()
		scene.mount(view)
		await scene.untilRendered()
		let rect = view.children[0] as Rect
		expect(rect.width).toBe(0)
		view.size = {width: 2, height: 3}
		await scene.untilRendered()
		expect([rect.width, rect.height]).toEqual([2, 3])
		view.size.height = 5
		await scene.untilRendered()
		expect(rect.height).toBe(5)
		view.size = null
		await scene.untilRendered()
		scene.dispose()
	})

	test('conditional bindings are lazy, dispose on disable and reconnect after remount', async () => {
		let scene = new PaintScene()
		let view = new BoundView()
		scene.mount(view)
		await scene.untilRendered()
		let [optional, ordinary] = view.children as readonly Rect[]
		let trace = (node: Rect) => view.log.mock.calls.filter(call => call[1] === node).map(call => call[0])
		expect(view.read).not.toHaveBeenCalled()
		expect(trace(ordinary)).toEqual(['created', 'update', 'connect'])
		expect(trace(optional)).toEqual([])

		// A skipped conditional read must not suppress the next binding's dependency.
		view.size = 14
		await scene.untilRendered()
		expect(ordinary.width).toBe(14)
		expect(view.read).not.toHaveBeenCalled()
		view.active = true
		await scene.untilRendered()
		expect(trace(optional)).toEqual(['created', 'update', 'connect'])
		expect(trace(ordinary)).toHaveLength(4)
		view.size = 22
		await scene.untilRendered()
		expect(optional.width).toBe(22)
		expect(ordinary.width).toBe(22)
		view.active = false
		await scene.untilRendered()
		expect(trace(optional)).toEqual(['created', 'update', 'connect', 'update', 'dispose'])
		view.remove()
		scene.mount(view)
		await scene.untilRendered()
		expect(trace(ordinary).slice(-2)).toEqual(['disconnect', 'connect'])
		expect(trace(optional).filter(name => name === 'dispose')).toHaveLength(1)
		scene.dispose()
	})
})


/** Promises can contribute siblings to an existing fragment without replacing the parent. */
class AsyncView extends PaintComponent {

	/** Initial request and pending label. */
	source = Promise.withResolvers<PaintCompiledTemplateResult>()
	label = 'pending'

	protected override render() {
		return paint`
			<Text>start</Text>
			<lu:await ${this.source.promise}><Text>${this.label}</Text></lu:await>
			<Text>end</Text>
		`
	}
}


describe('Asynchronous paint content', () => {
	test('pending updates retain position, ignore superseded resolutions and preserve settled content', async () => {
		let scene = new PaintScene()
		let view = new AsyncView()
		scene.mount(view)
		await scene.untilRendered()
		expect(labels(view)).toEqual(['start', 'pending', 'end'])
		let first = view.source
		view.source = Promise.withResolvers<PaintCompiledTemplateResult>()
		view.label = 'loading'
		await scene.untilRendered()
		first.resolve(paint`<Text>stale</Text>`)
		await scene.untilRendered()
		expect(labels(view)).toEqual(['start', 'loading', 'end'])
		view.source.resolve(paint`<Text>A</Text><Text>B</Text>`)
		await scene.untilRendered()
		expect(labels(view)).toEqual(['start', 'A', 'B', 'end'])
		view.label = 'unused'
		await scene.untilRendered()
		expect(labels(view)).toEqual(['start', 'A', 'B', 'end'])
		scene.dispose()
	})

	test('changing only fallback inputs keeps the original request', async () => {
		let scene = new PaintScene()
		let view = new AsyncView()
		scene.mount(view)
		await scene.untilRendered()
		view.label = 'loading'
		await scene.untilRendered()
		expect(labels(view)).toEqual(['start', 'loading', 'end'])

		view.source.resolve(paint`<Text>ready</Text>`)
		await scene.untilRendered()
		expect(labels(view)).toEqual(['start', 'ready', 'end'])
		scene.dispose()
	})

	test('plain promises inside mixed arrays settle independently and survive temporary detachment', async () => {
		let first = Promise.withResolvers<string>()
		let second = Promise.withResolvers<string>()

		/** Independent markers must move with their containing fragment. */
		class Promises extends PaintComponent {
			protected override render() {
				return paint`<Row>${[first.promise, ['middle', second.promise]]}</Row>`
			}
		}

		let scene = new PaintScene()
		let view = new Promises()
		scene.mount(view)
		await scene.untilRendered()
		let row = view.children[0] as Row
		second.resolve('last')
		await scene.untilRendered()
		expect(labels(row)).toEqual(['middle', 'last'])
		view.remove()
		first.resolve('first')
		await Promise.resolve()
		expect(labels(row)).toEqual(['middle', 'last'])
		scene.mount(view)
		await scene.untilRendered()
		expect(labels(row)).toEqual(['first', 'middle', 'last'])
		scene.dispose()
	})

	test('a discarded promise cannot keep the Lupos async scope waiting', async () => {
		let scene = new PaintScene()
		let view = new AsyncView()
		let stale = view.source
		await UpdateQueue.runUntilSettled(async () => {
			scene.mount(view)
			await scene.untilRendered()
			view.source = Promise.withResolvers<PaintCompiledTemplateResult>()
			await scene.untilRendered()
			view.source.resolve(paint`<Text>ready</Text>`)
		})
		expect(labels(view)).toEqual(['start', 'ready', 'end'])
		stale.reject(new Error('Superseded request'))
		await scene.untilRendered()
		expect(labels(view)).toEqual(['start', 'ready', 'end'])
		scene.dispose()
	})

	test('a settled promise waits for its slot to reconnect, even with a mounted marker', async () => {
		let scene = new PaintScene()
		let group = new Row()
		scene.mount(group)
		let source = Promise.withResolvers<string>()
		let slot = new PaintTemplateSlot(group)
		slot.update(source.promise)
		slot.afterConnectCallback(0)
		slot.beforeDisconnectCallback(0)
		source.resolve('done')
		await Promise.resolve()
		await scene.untilRendered()
		expect(labels(group)).toEqual([])

		slot.afterConnectCallback(0)
		await scene.untilRendered()
		expect(labels(group)).toEqual(['done'])
		slot.beforeDisconnectCallback(0)
		slot.dispose()
		scene.dispose()
	})

	test('an earlier parent update can discard a settled branch before it renders', async () => {
		let slot = new PaintTemplateSlot()
		let parent = {
			iid: getIncrementalId(),
			willUpdate: () => UpdateQueue.enqueue(parent),
			update: () => slot.clear(),
		}
		let make = vi.spyOn(slot, 'makeTemplate')
		slot.afterConnectCallback(0)
		slot.updateAwait(Promise.resolve(paint`<Text>discarded</Text>`))
		parent.willUpdate()
		await UpdateQueue.untilComplete()
		expect(make).not.toHaveBeenCalled()
		expect(slot.hasContent()).toBe(false)
		slot.dispose()
	})

	test('waits for a pending slot reused by a render scope', async () => {
		let slot = new PaintTemplateSlot()
		let source = Promise.withResolvers<string>()
		slot.afterConnectCallback(0)
		slot.updateAwait(source.promise)

		let render = UpdateQueue.runUntilSettled(async () => {
			slot.updateAwait(source.promise)
		}).then(() => slot.hasContent())

		await UpdateQueue.untilComplete()
		await UpdateQueue.untilComplete()
		await UpdateQueue.untilComplete()
		source.resolve('done')
		expect(await render).toBe(true)
		slot.dispose()
	})

	test('replacement without fallback retains content and a synchronous write cancels the request', async () => {
		let scene = new PaintScene()
		let group = new Row()
		scene.mount(group)
		let slot = new PaintTemplateSlot(group)
		slot.afterConnectCallback(0)
		slot.update('old')
		let source = Promise.withResolvers<string>()
		slot.updateAwait(source.promise)
		await scene.untilRendered()
		expect(labels(group)).toEqual(['old'])

		slot.update('new')
		source.resolve('discarded')
		await scene.untilRendered()
		expect(labels(group)).toEqual(['new'])
		slot.dispose()
		scene.dispose()
	})

	test('disposal stops a pending source even when its marker is still mounted', async () => {
		let scene = new PaintScene()
		let group = new Row()
		scene.mount(group)
		let source = Promise.withResolvers<string>()
		let slot = new PaintTemplateSlot(group)
		slot.update(source.promise)
		slot.afterConnectCallback(0)
		await scene.untilRendered()

		slot.dispose()
		source.resolve('discarded')
		await scene.untilRendered()
		expect(labels(group)).toEqual([])
		scene.dispose()
	})

	test('an active rejection clears the fallback and reports through the scene', async () => {
		let scene = new PaintScene()
		let view = new AsyncView()
		scene.mount(view)
		await scene.untilRendered()
		view.source.reject(new Error('Failed request'))
		await expect(scene.untilRendered()).rejects.toThrow('Failed request')
		expect(labels(view)).toEqual(['start', 'end'])
		scene.dispose()
	})
})
