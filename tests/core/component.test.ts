import './setup'
import {computed, hasSubscribers, PartCallbackParameterMask, UpdateQueue, watch} from 'lupos'
import {describe, expect, test, vi} from 'vitest'
import {MemoryRenderer, PaintComment, PaintComponent, PaintGroup, PaintScene, Rect} from '../../out/index.js'


/** A compiled component with an observed input and a retained child. */
class Bar extends PaintComponent {

	/** Input observed by the Lupos compiler. */
	value = 2

	/** Alternate input for dependency switching. */
	other = 7

	/** Select the dependency used by render. */
	alternate = false

	/** Stable child kept across renders. */
	readonly rect = new Rect(0, 3)

	/** The retained content slot used to check lifecycle state. */
	get slot() {
		return this.$contentSlot!
	}

	/** Record completed updates outside the render tracker. */
	readonly updated = vi.fn()

	override render() {
		this.rect.width = this.alternate ? this.other : this.value
		return this.rect
	}

	protected override onUpdated() {
		this.updated()
	}
}


describe('PaintComponent compiled by luc', () => {
	test.each(['hook', 'event'])('stops the first update when the %s removes its host', async source => {
		let calls: string[] = []
		let interrupt = true

		/** Records the update stages that run before and after reconnection. */
		class View extends PaintComponent {
			protected override onUpdated() {
				calls.push('hook')
				if (interrupt && source === 'hook') {
					this.remove()
				}
			}

			protected override onReady() {
				calls.push('ready')
			}
		}

		let scene = new PaintScene()
		let view = new View()
		view.on('updated', () => {
			calls.push('event')
			if (interrupt && source === 'event') {
				view.remove()
			}
		})

		scene.mount(view)
		await scene.untilRendered()
		expect(calls).toEqual(source === 'hook' ? ['hook'] : ['hook', 'event'])

		calls.length = 0
		interrupt = false
		scene.mount(view)
		await scene.untilRendered()
		expect(calls).toEqual(['hook', 'event', 'ready'])
		scene.dispose()
	})

	test('reset feedback counts at completion without registering one callback per component', async () => {
		let scene = new PaintScene()
		let bars = Array.from({length: 100}, () => new Bar())
		for (let bar of bars) {
			scene.mount(bar)
		}
		await scene.untilRendered()

		let complete = vi.spyOn(UpdateQueue, 'whenComplete')
		try {
			for (let bar of bars) {
				bar.willUpdate()
			}
			await UpdateQueue.untilComplete()
			expect(complete.mock.calls.length).toBeLessThan(bars.length)
			expect(bars.every(bar => bar.updated.mock.calls.length === 2)).toBe(true)
		}
		finally {
			complete.mockRestore()
			scene.dispose()
		}
	})

	test('only components have a stable Lupos update ID', async () => {
		let bar = new Bar()
		let id = bar.iid
		expect(Number.isInteger(id)).toBe(true)
		expect(new Bar().iid).not.toBe(id)
		expect(new PaintGroup()).not.toHaveProperty('iid')
		expect(bar.rect).not.toHaveProperty('iid')

		let scene = new PaintScene()
		scene.mount(bar)
		await scene.untilRendered()
		bar.remove()
		scene.mount(bar)
		await scene.untilRendered()
		expect(bar.iid).toBe(id)
		scene.dispose()
	})

	test('only the current connection receives the pending update', async () => {
		let updated = vi.fn()
		let ordinary = vi.fn()

		/** Represents a component that requests a new update callback on every connection. */
		class Tracked extends Bar {
			override onConnected() {
				this.whenUpdated(updated)
			}
		}

		let scene = new PaintScene()
		let bar = new Tracked()
		bar.once('updated', ordinary)
		for (let i = 0; i < 4; i++) {
			scene.mount(bar)
			bar.remove()
			expect(bar.hasListenerType('will-disconnect')).toBe(false)
		}

		scene.mount(bar)
		await scene.untilRendered()
		expect(updated).toHaveBeenCalledOnce()
		expect(ordinary).toHaveBeenCalledOnce()
		expect(bar.hasListeners()).toBe(false)

		bar.whenUpdated(updated)
		bar.remove()
		await Promise.resolve()
		expect(updated).toHaveBeenCalledOnce()
		expect(bar.hasListeners()).toBe(false)
		scene.dispose()
	})

	test('connection queues the first update and readiness runs once across remounts', async () => {
		let trace: string[] = []

		/** Record lifecycle transitions and the state visible to each hook. */
		class Tracked extends Bar {

			/** Creation precedes the first connection. */
			override onCreated() {
				trace.push('created')
			}

			/** An update waiter can be registered as soon as the component connects. */
			override onConnected() {
				trace.push(UpdateQueue.hasEnqueued(this) ? 'queued' : 'idle')
				this.whenUpdated(() => trace.push('updated event'))
			}

			/** Reconciliation precedes the update callback. */
			protected override onUpdated() {
				trace.push(this.firstChild === this.rect ? 'updated' : 'missing')
			}

			/** Readiness follows the updated event. */
			protected override onReady() {
				trace.push('ready')
			}

			/** Called before disconnection. Records the hook's position in the removal sequence. */
			override onWillDisconnect() {
				trace.push('disconnect')
			}
		}

		let scene = new PaintScene()
		let bar = new Tracked()
		let connected = bar.untilConnected()
		expect(bar).not.toHaveProperty('refs')
		scene.mount(bar)
		bar.willUpdate()
		bar.willUpdate()
		await Promise.all([connected, bar.untilUpdated(), scene.untilRendered()])
		expect(trace).toEqual(['created', 'queued', 'updated', 'updated event', 'ready'])

		trace.length = 0
		let disconnect = bar.untilWillDisconnect()
		bar.remove()
		await disconnect
		expect(bar.hasListeners()).toBe(false)
		scene.mount(bar)
		await scene.untilRendered()
		await bar.untilUpdated()
		expect(trace).toEqual(['disconnect', 'queued', 'updated', 'updated event'])
		scene.dispose()
	})

	test('a remount replaces an uncommitted slot parameter, including with zero', async () => {
		let scene = new PaintScene()
		let view = new Bar()
		scene.mount(view)
		await scene.untilRendered()

		let connect = vi.spyOn(view.slot, 'afterConnectCallback')
		view.beforeDisconnectCallback(0)
		view.afterConnectCallback(PartCallbackParameterMask.MoveImmediately)
		view.beforeDisconnectCallback(0)
		view.afterConnectCallback(0)
		await scene.untilRendered()
		expect(connect).toHaveBeenCalledExactlyOnceWith(0)
		view.willUpdate()
		await scene.untilRendered()
		expect(connect).toHaveBeenCalledOnce()
		scene.dispose()
	})

	test('finishing an earlier leave cannot end a later disconnection', async () => {
		let scene = new PaintScene()
		let view = new Bar()
		scene.mount(view)
		await scene.untilRendered()

		let first = Promise.withResolvers<void>()
		let second = Promise.withResolvers<void>()
		vi.spyOn(view.slot, 'beforeDisconnectCallback')
			.mockReturnValueOnce(first.promise)
			.mockReturnValueOnce(second.promise)

		let oldLeave = view.beforeDisconnectCallback(0)
		view.afterConnectCallback(0)
		expect(view.disconnecting).toBe(false)
		await scene.untilRendered()

		let newLeave = view.beforeDisconnectCallback(0)
		first.resolve()
		await oldLeave
		expect(view.disconnecting).toBe(true)

		second.resolve()
		await newLeave
		expect(view.disconnecting).toBe(false)
		scene.dispose()
	})

	test('a render result can switch between a marker, a mixed list and no content', async () => {
		let anchor = new PaintComment('slot')
		let rect = new Rect(7, 4)

		/** Keep the same insertion point for all populated states. */
		class Conditional extends PaintComponent {

			/** Choose which nodes should be retained. */
			mode = 0

			/** Return programmatic nodes until compiled templates are available. */
			override render() {
				if (this.mode === 0) {
					return anchor
				}
				else if (this.mode === 1) {
					return [rect, anchor]
				}
				else if (this.mode === 2) {
					return [anchor, rect]
				}

				return null
			}
		}

		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let host = new Conditional()
		scene.mount(host)
		await scene.untilRendered()
		expect(host.childNodes).toEqual([anchor])
		expect(host.children).toEqual([])
		expect(host.localBox).toBeNull()

		host.mode = 1
		await scene.untilRendered()
		expect(host.childNodes).toEqual([rect, anchor])
		expect(renderer.items).toEqual([rect])
		expect(host.localBox?.width).toBe(7)
		host.mode = 2
		await scene.untilRendered()
		expect(host.childNodes).toEqual([anchor, rect])
		expect(renderer.frames).toHaveLength(2)

		host.mode = 3
		await scene.untilRendered()
		expect(host.childNodes).toEqual([])
		expect(anchor.attached).toBe(false)
		expect(renderer.items).toEqual([])
		scene.dispose()
	})

	test('a renderer can queue a component and the same frame promise waits for both draws', async () => {
		let bar = new Bar()
		let widths: number[] = []
		let scene = new PaintScene({
			render() {
				widths.push(bar.localBox!.width)
				if (widths.length === 1) {
					bar.value = 17
				}
			},
			clear() {},
		})

		scene.mount(bar)
		await scene.untilRendered()
		expect(widths).toEqual([2, 17])
		expect(bar.updated).toHaveBeenCalledTimes(2)
		scene.dispose()
	})

	test('observed fields batch, and old dependencies are discarded', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let bar = new Bar()
		bar.value = 12
		scene.mount(bar)
		await scene.untilRendered()
		expect(renderer.items[0]).toBe(bar.rect)
		expect(bar.rect.width).toBe(12)

		bar.value = 13
		bar.value = 14
		bar.value = 15
		await scene.untilRendered()
		expect(bar.updated).toHaveBeenCalledTimes(2)
		expect(renderer.frames).toHaveLength(2)
		expect(renderer.items[0]).toBe(bar.rect)
		expect(bar.rect.width).toBe(15)

		bar.alternate = true
		await scene.untilRendered()
		bar.value = 90
		await UpdateQueue.untilComplete()
		expect(bar.updated).toHaveBeenCalledTimes(3)
		expect(renderer.items[0]).toBe(bar.rect)
		expect(bar.rect.width).toBe(7)
		scene.dispose()
	})

	test('a component update with unchanged graphic properties skips presentation', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let bar = new Bar()
		scene.mount(bar)
		await scene.untilRendered()

		bar.willUpdate()
		await scene.untilRendered()
		expect(bar.updated).toHaveBeenCalledTimes(2)
		expect(renderer.frames).toHaveLength(1)
		expect(renderer.items[0]).toBe(bar.rect)
		scene.dispose()
	})

	test('computed properties use the Lupos lifecycle and reconnect with fresh values', async () => {
		/** Lupos installs the computed getter in the component lifecycle. */
		class Doubled extends Bar {
			/** Derived width. */
			@computed
			get doubled() {
				return this.value * 2
			}

			override render() {
				this.rect.width = this.doubled
				return this.rect
			}
		}

		let scene = new PaintScene()
		let component = new Doubled()
		scene.mount(component)
		await scene.untilRendered()
		expect(component.localBox?.width).toBe(4)
		component.value = 8
		await scene.untilRendered()
		expect(component.localBox?.width).toBe(16)
		component.remove()
		component.value = 9
		await scene.untilRendered()
		scene.mount(component)
		await scene.untilRendered()
		expect(component.localBox?.width).toBe(18)
		scene.dispose()
	})

	test('watchers run before first render and are disconnected with the subtree', async () => {
		let watched = vi.fn()

		/** Derive an input before measuring the first frame. */
		class Watched extends Bar {
			/** Value supplied by the parent. */
			input = 10

			/** Apply the latest input while this component is mounted. */
			@watch('input', {immediate: true})
			applyInput(value: number) {
				watched(value)
				this.value = value + 1
			}
		}

		/** Assign the child in the constructor so only the scene connects it. */
		class Host extends PaintComponent {

			/** Child observer owned by the scene. */
			readonly child: Watched

			constructor() {
				super()
				this.child = new Watched()
			}

			override render() {
				return this.child
			}
		}

		let scene = new PaintScene()
		let host = new Host()
		let child = host.child
		scene.mount(host)
		await scene.untilRendered()
		expect(child.connected).toBe(false)
		scene.connectComponent(child)
		await scene.untilRendered()
		expect(child.localBox?.width).toBe(11)
		expect(child.updated).toHaveBeenCalledTimes(1)

		child.input = 20
		await scene.untilRendered()
		expect(child.localBox?.width).toBe(21)
		child.remove()
		child.input = 30
		await scene.untilRendered()
		expect(watched).toHaveBeenCalledTimes(2)
		scene.dispose()
	})

	test('moving preserves the connection and detached components skip queued updates', async () => {
		let lifecycle: string[] = []

		/** Record hook order for each connection. */
		class Tracked extends Bar {
			override onCreated() {
				lifecycle.push('created')
			}

			override onConnected() {
				lifecycle.push('connected')
			}

			override onWillDisconnect() {
				lifecycle.push('disconnect')
			}
		}

		let scene = new PaintScene()
		let a = new PaintGroup()
		let b = new PaintGroup()
		let child = new Tracked()
		let disconnected = vi.fn()
		child.on('will-disconnect', disconnected)
		scene.mount(a)
		scene.mount(b)
		a.appendChild(child)
		await scene.untilRendered()
		expect(child.attached).toBe(true)
		expect(child.connected).toBe(false)
		expect(lifecycle).toEqual([])

		scene.connectComponent(child)
		scene.connectComponent(child)
		await scene.untilRendered()

		b.appendChild(child)
		await scene.untilRendered()
		expect(lifecycle).toEqual(['created', 'connected'])

		child.value = 20
		b.remove()
		await scene.untilRendered()
		expect(child.attached).toBe(false)
		expect(child.hasListener('will-disconnect', disconnected)).toBe(true)
		expect(child.updated).toHaveBeenCalledTimes(1)

		let notify = vi.spyOn(child, 'willUpdate')
		child.value = 30
		await UpdateQueue.untilComplete()
		expect(notify).not.toHaveBeenCalled()

		scene.mount(b)
		expect(child.connected).toBe(false)
		scene.connectComponent(child)
		await scene.untilRendered()
		expect(child.localBox?.width).toBe(30)
		expect(lifecycle).toEqual(['created', 'connected', 'disconnect', 'connected'])
		scene.dispose()
		expect(disconnected).toHaveBeenCalledTimes(2)
	})

	test('returns the slot leave and ignores its completion after a reconnect', async () => {
		let scene = new PaintScene()
		let child = new Bar()
		scene.mount(child)
		await scene.untilRendered()
		let leave = Promise.withResolvers<void>()
		vi.spyOn(child.slot, 'beforeDisconnectCallback').mockReturnValueOnce(leave.promise)
		let pending = child.beforeDisconnectCallback(0)
		expect(pending).toBe(leave.promise)
		expect(child.disconnecting).toBe(true)

		child.afterConnectCallback(0)
		leave.resolve()
		await pending
		expect(child.connected).toBe(true)
		expect(child.disconnecting).toBe(false)
		scene.dispose()
	})

	test('disconnect listeners may release their own node without a second removal', async () => {
		let scene = new PaintScene()
		let child = new Bar()
		let sibling = new PaintGroup()
		child.on('will-disconnect', () => child.remove())
		scene.mount(child)
		scene.mount(sibling)
		await scene.untilRendered()
		child.remove()
		await scene.untilRendered()
		expect(scene.root.children).toEqual([sibling])
		expect(child.attached).toBe(false)
		scene.dispose()
	})

	test('moving between scenes cancels the old render and replays in the new scene', async () => {
		let first = new MemoryRenderer()
		let second = new MemoryRenderer()
		let a = new PaintScene(first)
		let b = new PaintScene(second)
		let bar = new Bar()
		a.mount(bar)
		await a.untilRendered()

		bar.value = 11
		b.mount(bar)
		await Promise.all([a.untilRendered(), b.untilRendered()])
		expect(first.items).toEqual([])
		expect(second.items[0]).toBe(bar.rect)
		expect(bar.rect.width).toBe(11)
		expect(bar.updated).toHaveBeenCalledTimes(2)
		expect(bar.rect.scene).toBe(b)
		a.dispose()
		b.dispose()
	})

	test('an earlier child can update before removal but only the settled scene is drawn', async () => {
		let a = new Bar()
		let b = new Bar()

		/** The parent is created last, after both potential children. */
		class List extends PaintComponent {
			/** Select a different list without replacing child instances. */
			mode = 0

			override render() {
				return this.mode === 0 ? [a, b] : this.mode === 1 ? [b, a] : null
			}
		}

		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let list = new List()
		scene.mount(a)
		scene.mount(b)
		scene.mount(list)
		await scene.untilRendered()
		list.mode = 1
		await scene.untilRendered()
		expect(renderer.items).toEqual([b.rect, a.rect])
		expect(a.updated).toHaveBeenCalledTimes(1)

		a.value = 42
		list.mode = 2
		await scene.untilRendered()
		expect(a.updated).toHaveBeenCalledTimes(2)
		expect(renderer.frames).toHaveLength(3)
		expect(a.attached).toBe(false)
		expect(renderer.items).toEqual([])
		scene.dispose()
	})

	test('Lupos updates by creation order while the renderer follows the final tree order', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let trace: number[] = []
		let a = new Bar()
		let b = new Bar()
		let left = new PaintGroup()
		let right = new PaintGroup()
		left.appendChild(a)
		right.appendChild(b)

		scene.mount(left)
		scene.mount(right)
		scene.connectComponent(a)
		scene.connectComponent(b)

		/** Swap the pending components by moving their ancestors. */
		class List extends PaintComponent {

			/** Reconcile the two branches in reverse order. */
			reversed = false

			override render() {
				return this.reversed ? [right, left] : [left, right]
			}
		}

		let list = new List()
		scene.mount(list)
		await scene.untilRendered()
		list.on('updated', () => trace.push(list.iid))
		a.on('updated', () => trace.push(a.iid))
		b.on('updated', () => trace.push(b.iid))

		a.value = 10
		b.value = 20
		list.reversed = true
		await scene.untilRendered()
		expect(trace).toEqual([a.iid, b.iid, list.iid])
		expect(renderer.items).toEqual([b.rect, a.rect])
		expect(renderer.frames).toHaveLength(2)
		expect(a.updated).toHaveBeenCalledTimes(2)
		expect(b.updated).toHaveBeenCalledTimes(2)
		scene.dispose()
	})

	test('writes from an updated hook settle before the first frame', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let bar = new Bar()
		bar.once('updated', () => {
			bar.value = 19
		})
		scene.mount(bar)
		await scene.untilRendered()
		expect(renderer.frames).toHaveLength(1)
		expect(renderer.items[0]).toBe(bar.rect)
		expect(bar.rect.width).toBe(19)
		scene.dispose()
	})

	test('a render exception leaves tracking balanced and the scene updater reusable', async () => {
		/** Exercise an exception within the dependency tracker. */
		class Failing extends Bar {
			override render() {
				if (this.value < 0) {
					throw new Error('Invalid width')
				}

				return super.render()
			}
		}

		let scene = new PaintScene()
		let bar = new Failing()
		scene.mount(bar)
		await scene.untilRendered()
		bar.value = -1
		await expect(scene.untilRendered()).rejects.toThrow('Invalid width')
		expect(hasSubscribers(bar, 'alternate')).toBe(true)

		bar.value = 12
		await scene.untilRendered()
		expect(bar.worldBox?.width).toBe(12)
		scene.dispose()
		expect(hasSubscribers(bar, 'alternate')).toBe(false)
	})

	test('an update loop rejects the pending frame and recovers in the next cycle', async () => {
		let scene = new PaintScene()
		let bar = new Bar()
		let repeat = () => {
			if (bar.updated.mock.calls.length < 102) {
				bar.willUpdate()
			}
		}
		bar.on('updated', repeat)
		scene.mount(bar)
		await expect(scene.untilRendered()).rejects.toThrow('did not settle')
		expect(bar.updated).toHaveBeenCalledTimes(100)

		bar.off('updated', repeat)
		bar.willUpdate()
		await scene.untilRendered()
		expect(bar.updated).toHaveBeenCalledTimes(101)
		expect(bar.localBox?.width).toBe(2)
		scene.dispose()
	})
})
