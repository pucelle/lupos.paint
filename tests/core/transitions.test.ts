import './setup'
import {describe, expect, test, vi} from 'vitest'
import {Direction, Matrix} from 'ff-kit'
import {DIRECT_PART_CHANGE, PartPositionType} from 'lupos'
import {
	fade, fly, frameRange, Line, MemoryRenderer, paint, PaintComponent, PaintGroup, PaintScene, PaintTemplateMaker,
	PaintTransitionBinding, Pattern, pathGrow, pathMove, Rect, rotate, scale, Transition,
} from 'lupos.paint'


/** Keep the clock independent of test runner speed. */
function manualScene() {
	let scene = new PaintScene()
	scene.transitions.manual = true
	return scene
}


/** Advance all animations together and let presentation settle. */
async function advance(scene: PaintScene, delta: number) {
	scene.transitions.advance(delta)
	await scene.untilRendered()
}


/** Common timing makes reversal and interpolation assertions exact. */
const TIMING = {duration: 100, easing: 'linear'} as const


describe('Scene transitions', () => {
	test('reverses a fade at its current opacity when a preceding path was empty', async () => {
		for (let restorePath of [false, true]) {
			let scene = manualScene()
			let rect = new Rect(10, 10)
			scene.mount(rect)
			let controller = new Transition(rect)
			let path = new Line(0, 0, 0, 0).path
			let effects = [pathMove({...TIMING, path}), fade(TIMING)]
			let entering = controller.enter(effects)
			await scene.untilRendered()
			await advance(scene, 40)
			expect(rect.worldOpacity).toBeCloseTo(0.4)

			if (restorePath) {
				effects[0] = pathMove({...TIMING, path: new Line(0, 0, 10, 0).path})
			}

			controller.leave(effects)
			await scene.untilRendered()
			expect(await entering).toBe(false)
			expect(rect.worldOpacity).toBeCloseTo(0.4)
			await advance(scene, 20)
			expect(rect.worldOpacity).toBeCloseTo(0.2)
			scene.dispose()
		}
	})

	test('keeps a new run started by an end listener out of the current finish pass', async () => {
		let scene = manualScene()
		let rect = new Rect(10, 10)
		scene.mount(rect)
		let first = new Transition(rect)
		let next = new Transition(rect)
		rect.once('transition-enter-ended', () => next.leave(fade(TIMING)))
		let entering = first.enter(fade(TIMING))
		await scene.untilRendered()
		let waits = [scene.transitions.untilEnd(), scene.transitions.untilEnd()]
		await scene.untilRendered()
		scene.transitions.finish()
		await scene.untilRendered()
		expect(await entering).toBe(true)
		expect(next.running).toBe(true)

		await advance(scene, 50)
		expect(rect.worldOpacity).toBeCloseTo(0.5)
		scene.transitions.finish()
		await Promise.all(waits)
		expect(scene.transitions.running).toBe(false)
		expect(rect.worldOpacity).toBe(1)
		scene.dispose()
	})

	test('finishes a delayed effect once its asynchronous properties arrive', async () => {
		let scene = manualScene()
		let rect = new Rect(10, 10)
		scene.mount(rect)
		let ready = Promise.withResolvers<void>()
		let frames: number[] = []
		let delayed = Transition.define(async () => {
			await ready.promise
			return {delay: 500, perFrame(value: number) { frames.push(value) }}
		})
		let entering = new Transition(rect).enter(delayed())
		await scene.untilRendered()
		scene.transitions.finish()
		expect(scene.transitions.running).toBe(true)
		expect(frames).toEqual([])
		ready.resolve()
		await scene.transitions.untilEnd()
		expect(await entering).toBe(true)
		expect(frames).toEqual([0, 1])
		expect(scene.transitions.running).toBe(false)
		scene.dispose()
	})

	test('all waiters include the last physical removal even when playback is idle', async () => {
		let scene = manualScene()
		let first = Promise.withResolvers<void>()
		let last = Promise.withResolvers<void>()
		scene.transitions.$waitForRemoval(first.promise)
		scene.transitions.$waitForRemoval(last.promise)
		let settled = vi.fn()
		let waits = [scene.transitions.untilEnd().then(settled), scene.transitions.untilEnd().then(settled)]
		await scene.untilRendered()
		first.resolve()
		await scene.untilRendered()
		expect(scene.transitions.running).toBe(false)
		expect(scene.transitions.$pending).toBe(true)
		expect(settled).not.toHaveBeenCalled()
		last.resolve()
		await Promise.all(waits)
		expect(settled).toHaveBeenCalledTimes(2)
		expect(scene.transitions.$pending).toBe(false)
		scene.dispose()
	})

	test('reports a failed removal to the scene and releases outstanding waits', async () => {
		let scene = manualScene()
		let error = new Error('Removal failed')
		let removal = Promise.withResolvers<void>()
		scene.transitions.$waitForRemoval(removal.promise)
		let first = expect(scene.transitions.untilEnd()).rejects.toBe(error)
		let second = expect(scene.transitions.untilEnd()).rejects.toBe(error)
		await scene.untilRendered()
		removal.reject(error)
		await Promise.all([first, second, expect(scene.untilRendered()).rejects.toBe(error)])
		await scene.transitions.untilEnd()
		expect(scene.transitions.$pending).toBe(false)
		scene.dispose()
	})

	test('disposing a scene releases waits during asynchronous preparation', async () => {
		let scene = manualScene()
		let rect = new Rect(10, 10)
		scene.mount(rect)
		let ready = Promise.withResolvers<null>()
		let delayed = Transition.define(() => ready.promise)
		let pending = new Transition(rect).enter(delayed())
		await scene.untilRendered()
		let waits = [scene.transitions.untilEnd(), scene.transitions.untilEnd()]
		await scene.untilRendered()
		scene.dispose()
		await Promise.all(waits)
		expect(await pending).toBe(false)
		expect(scene.transitions.$pending).toBe(false)
		ready.resolve(null)
	})

	test('shares the first frame, delay and dirty updates across renderers without remeasuring', async () => {
		let scene = manualScene()
		let rect = new Rect(40, 20)
		rect.opacity = 0.6
		rect.transform = Matrix.i().translate(5, 0)
		rect.layout = {shift: {x: 3, y: 0}}
		let measure = vi.spyOn(rect, '$measure')
		let first = new MemoryRenderer()
		let second = new MemoryRenderer()
		scene.addRenderer(first)
		scene.addRenderer(second)
		scene.mount(rect)
		let transition = new Transition(rect)
		let finished = transition.enter([
			fade({...TIMING, delay: 20}),
			scale({...TIMING, origin: Direction.Center}),
			fly({...TIMING, x: 10}),
		])
		await scene.untilRendered()
		expect(first.frames).toHaveLength(1)
		expect(rect.worldOpacity).toBe(0)
		expect(rect.worldTransform.e).toBe(38)
		await advance(scene, 20)
		expect(rect.worldOpacity).toBe(0)
		await advance(scene, 50)
		expect(rect.worldOpacity).toBeCloseTo(0.3)
		expect(rect.transform.e).toBe(5)
		expect(rect.worldTransform.e).toBeCloseTo(17)
		rect.opacity = 0.8
		await scene.untilRendered()
		expect(rect.worldOpacity).toBeCloseTo(0.4)
		await advance(scene, 50)
		expect(await finished).toBe(true)
		expect(rect.worldOpacity).toBe(0.8)
		expect(rect.worldTransform.e).toBe(8)
		expect(second.frames).toEqual(first.frames)
		expect(measure).toHaveBeenCalledTimes(1)
		expect(scene.transitions.running).toBe(false)
		scene.dispose()
	})

	test('cancels delayed effects, finishes custom frames and cancels on immediate detach', async () => {
		let scene = manualScene()
		let rect = new Rect(20, 10)
		scene.mount(rect)
		let transition = new Transition(rect)
		let pending = transition.enter(fade({delay: 500}))
		await scene.untilRendered()
		transition.cancel()
		expect(await pending).toBe(false)
		let cleanup = vi.fn()
		let frames: number[] = []
		let run = transition.enter(frameRange({
			...TIMING, cleanup,
			perFrame(value) {
				frames.push(value)
			},
		}))
		await scene.untilRendered()
		scene.transitions.finish()
		await scene.transitions.untilEnd()
		expect(await run).toBe(true)
		expect(frames).toEqual([0, 1])
		expect(cleanup).toHaveBeenCalledOnce()
		let leaving = transition.leave(rotate(TIMING))
		await scene.untilRendered()
		rect.remove()
		expect(await leaving).toBe(false)
		expect(scene.transitions.running).toBe(false)
		scene.dispose()
	})

	test('reveals the authored interval and follows a path without resizing either element', async () => {
		let scene = manualScene()
		let line = new Line(0, 0, 100, 0)
		line.reshape = {partial: [0.2, 0.8]}
		let rect = new Rect(10, 10)
		scene.root.append(line, rect)
		let measurement = vi.spyOn(line, '$measure')
		new Transition(line).enter(pathGrow(TIMING))
		new Transition(rect).enter(pathMove({...TIMING, path: line.path, orient: true}))
		await scene.untilRendered()
		expect(line.renderPath).toBeNull()
		expect(rect.worldTransform.e).toBeCloseTo(-100)
		await advance(scene, 50)
		expect(line.localBox?.width).toBeCloseTo(60)
		expect(line.paintedBox?.width).toBeCloseTo(31)
		expect(line.reshape?.partial).toEqual([0.2, 0.8])
		expect(rect.worldTransform.e).toBeCloseTo(-50)
		await advance(scene, 50)
		expect(line.renderPath).toBe(line.reshapedPath)
		expect(measurement).toHaveBeenCalledTimes(1)
		scene.dispose()
	})
})


/** The child with a local binding must ignore changes to its parent. */
class CachedView extends PaintComponent {

	/** Route branch changes through the actual paint compiler. */
	show = true

	/** Leave listeners must stay installed until the last frame. */
	ended = vi.fn()

	protected override render() {
		return paint`
			<lu:if ${this.show} cache>
				<PaintGroup :transition=${fade(TIMING)} @transition-leave-ended=${this.ended}>
					<Rect :transition=${scale(TIMING)} />
					<Rect :transition.global=${scale(TIMING)} />
				</PaintGroup>
			</lu:if>
		`
	}
}


/** A list updates in its own queue entry. */
class ListView extends PaintComponent {

	/** Explicit keys survive replacement of the data snapshot. */
	items = [{id: 1}, {id: 2}]

	protected override render() {
		return paint`
			<lu:for ${item} of ${this.items} key="id">
				<Rect .width=${item.id} :transition=${fade(TIMING)} />
			</lu:for>
		`
	}
}


describe('Compiled transition bindings', () => {
	test('a leaving component stops updates while attached and resumes on reversal', async () => {
		class Child extends PaintComponent {

			/** Renders a rectangle whose leave transition keeps the component visible. */
			protected override render() {
				return paint`<Rect :transition.global=${fade(TIMING)} />`
			}
		}

		class View extends PaintComponent {

			/**
			 * Whether the cached component is visible.
			 * Interrupting its leave preserves the instance.
			 */
			show = true

			protected override render() {
				return paint`<lu:if ${this.show} cache><Child /></lu:if>`
			}
		}

		let scene = manualScene()
		let view = new View()
		scene.mount(view)
		await scene.untilRendered()
		await advance(scene, 100)
		let child = view.firstChild as Child
		let updated = vi.fn()
		child.on('updated', updated)

		view.show = false
		child.willUpdate()
		await scene.untilRendered()
		expect(child.attached).toBe(true)
		expect(child.connected).toBe(false)
		expect(child.disconnecting).toBe(true)
		expect(updated).not.toHaveBeenCalled()

		await advance(scene, 40)
		view.show = true
		await scene.untilRendered()
		await advance(scene, 100)
		await scene.transitions.untilEnd()
		expect(view.firstChild).toBe(child)
		expect(child.attached).toBe(true)
		expect(child.connected).toBe(true)
		expect(child.disconnecting).toBe(false)
		expect(updated).toHaveBeenCalledOnce()
		scene.dispose()
	})

	test('a template waits for loop rows and pending await content', async () => {
		class View extends PaintComponent {

			/** Whether the wrapper containing both active blocks is visible. */
			show = true
			items = [1]
			source = Promise.withResolvers<null>()

			protected override render() {
				return this.show ? paint`
					<PaintGroup>
						<lu:for ${item} of ${this.items}>
							<Rect .width=${item} :transition.leave.global=${fade(TIMING)} />
						</lu:for>
						<lu:await ${this.source.promise}>
							<Rect :transition.leave.global=${fade({...TIMING, duration: 200})} />
						</lu:await>
					</PaintGroup>
				` : null
			}
		}

		let scene = manualScene()
		let view = new View()
		scene.mount(view)
		await scene.untilRendered()
		let group = view.children[0] as PaintGroup
		let [row, pending] = group.children

		view.show = false
		await scene.untilRendered()
		await advance(scene, 100)
		expect(group.attached).toBe(true)
		expect(row.worldOpacity).toBe(0)
		expect(pending.worldOpacity).toBeCloseTo(0.5)

		await advance(scene, 100)
		await scene.transitions.untilEnd()
		expect(group.attached).toBe(false)
		view.source.resolve(null)
		scene.dispose()
	})

	test('only siblings in the same template wait for a leave', async () => {
		for (let split of [false, true]) {
			class Pair extends PaintComponent {

				/** Whether both siblings are rendered together. */
				show = true

				protected override render() {
					if (!this.show) {
						return null
					}

					return split
						? [paint`<Rect :transition.leave=${fade(TIMING)} />`, paint`<Rect />`]
						: paint`<Rect :transition.leave=${fade(TIMING)} /><Rect />`
				}
			}

			let scene = manualScene()
			let view = new Pair()
			scene.mount(view)
			await scene.untilRendered()
			let [first, second] = view.children

			view.show = false
			await scene.untilRendered()
			expect(first.attached).toBe(true)
			expect(second.attached).toBe(!split)

			await advance(scene, 100)
			await scene.transitions.untilEnd()
			expect(first.attached).toBe(false)
			expect(second.attached).toBe(false)
			scene.dispose()
		}
	})

	test('applies masks, reverses pending removal and releases the cached subtree after leave', async () => {
		let scene = manualScene()
		let view = new CachedView()
		scene.mount(view)
		await scene.untilRendered()
		let group = view.children[0] as PaintGroup
		let [local, global] = group.children
		expect(local.worldTransform.a).toBe(1)
		expect(global.worldTransform.a).toBe(0)
		await advance(scene, 100)
		view.show = false
		await scene.untilRendered()
		await advance(scene, 40)
		expect(group.worldOpacity).toBeCloseTo(0.6)
		expect(global.worldTransform.a).toBeCloseTo(0.6)
		view.show = true
		await scene.untilRendered()
		expect(view.children[0]).toBe(group)
		expect(group.worldOpacity).toBeCloseTo(0.6)
		await advance(scene, 40)
		await scene.transitions.untilEnd()
		expect(group.worldOpacity).toBe(1)
		expect(view.ended).not.toHaveBeenCalled()
		view.show = false
		await scene.untilRendered()
		await advance(scene, 100)
		await scene.transitions.untilEnd()
		expect(group.attached).toBe(false)
		expect(view.ended).toHaveBeenCalledOnce()
		group.fire('transition-leave-ended')
		expect(view.ended).toHaveBeenCalledTimes(2)
		view.show = true
		await scene.untilRendered()
		expect(view.children[0]).toBe(group)
		expect(group.worldOpacity).toBe(0)
		scene.dispose()
	})

	test('a cached subtree holds a finished leave frame only until physical detach', async () => {
		class View extends PaintComponent {

			/** Whether the retained subtree is visible in the current connection. */
			show = true

			protected override render() {
				return paint`
					<lu:if ${this.show} cache>
						<PaintGroup>
							<Rect :transition.leave.global=${fade(TIMING)} />
							<Rect :transition.leave.global=${fade({...TIMING, duration: 200})} />
						</PaintGroup>
					</lu:if>
				`
			}
		}

		let scene = manualScene()
		let view = new View()
		scene.mount(view)
		await scene.untilRendered()
		let group = view.children[0] as PaintGroup
		let [first, second] = group.children

		view.show = false
		await scene.untilRendered()
		await advance(scene, 100)
		expect(first.attached).toBe(true)
		expect(first.worldOpacity).toBe(0)
		expect(second.worldOpacity).toBeCloseTo(0.5)

		await advance(scene, 100)
		await scene.transitions.untilEnd()
		expect(group.attached).toBe(false)
		expect(first.$effectiveOpacity).toBe(1)
		expect(second.$effectiveOpacity).toBe(1)

		view.show = true
		await scene.untilRendered()
		expect(view.children[0]).toBe(group)
		expect(first.worldOpacity).toBe(1)
		expect(second.worldOpacity).toBe(1)
		scene.dispose()
	})

	test('unkeyed duplicate rows return in occurrence order during leave', async () => {
		class Repeated extends PaintComponent {

			/** The repeated values, each of which occupies a separate row. */
			items = [2, 2, 2]

			/** Renders a separate transition for each occurrence of a value. */
			protected override render() {
				return paint`
					<lu:for ${item} of ${this.items}>
						<Rect .width=${item} :transition=${fade(TIMING)} />
					</lu:for>
				`
			}
		}

		let scene = manualScene()
		let view = new Repeated()
		scene.mount(view)
		await scene.untilRendered()
		await advance(scene, 100)
		let [first, second, third] = view.children
		view.items = []
		await scene.untilRendered()
		await advance(scene, 30)
		view.items = [2, 2]
		await scene.untilRendered()
		await advance(scene, 100)
		await scene.transitions.untilEnd()
		expect(view.children).toHaveLength(2)
		expect(view.children[0]).toBe(first)
		expect(view.children[1]).toBe(second)
		expect(third.attached).toBe(false)
		scene.dispose()
	})

	test('a dense reorder resumes a leaving row before its pending removal can finish', async () => {
		let scene = manualScene()
		let view = new ListView()
		view.items = Array.from({length: 96}, (_, i) => ({id: i + 1}))
		scene.mount(view)
		await scene.untilRendered()
		await advance(scene, 100)

		let original = view.children.slice()
		let leaving = original[12]
		let items = view.items
		view.items = items.filter((_, i) => i !== 12)
		await scene.untilRendered()
		await advance(scene, 30)
		expect(leaving.worldOpacity).toBeCloseTo(0.7)

		view.items = items.slice().reverse()
		await scene.untilRendered()
		await advance(scene, 100)
		await scene.transitions.untilEnd()
		expect(view.children).toEqual(original.reverse())
		expect(leaving.attached).toBe(true)
		expect(leaving.worldOpacity).toBe(1)
		scene.dispose()
	})

	test('retains keyed rows on reorder and when restored during leave', async () => {
		let scene = manualScene()
		let view = new ListView()
		scene.mount(view)
		await scene.untilRendered()
		await advance(scene, 100)
		let [first, second] = view.children
		view.items = [{id: 2}, {id: 1}]
		await scene.untilRendered()
		expect(view.children).toEqual([second, first])
		expect(scene.transitions.running).toBe(false)
		view.items = [{id: 2}]
		await scene.untilRendered()
		await advance(scene, 30)
		expect(first.worldOpacity).toBeCloseTo(0.7)
		view.items = [{id: 1}, {id: 2}]
		await scene.untilRendered()
		expect(view.children[0]).toBe(first)
		await advance(scene, 30)
		expect(first.worldOpacity).toBe(1)
		expect(view.children).toHaveLength(2)
		scene.dispose()
	})
})



/** A root fragment has no physical parent until the outer component commits its range. */
class DirectView extends PaintComponent {

	/** Swap an uncached range through the compiler's nullable template path. */
	show = true

	/** Each ordinary update may replace the provider, without replaying entry. */
	duration = 100

	/** Record leave completion on the original target. */
	ended = vi.fn()

	protected override render() {
		return paint`
			<lu:if ${this.show}>
				<Rect :transition=${() => fade({...TIMING, duration: this.duration})}
					@transition-leave-ended=${this.ended} />
			</lu:if>
		`
	}
}


describe('Transition interruption and disposal', () => {
	test('reverses an uncached root during leave and discards it after completion', async () => {
		let view = new DirectView()
		let scene = manualScene()
		scene.mount(view)
		await scene.untilRendered()
		let child = view.children[0]
		await advance(scene, 100)
		view.duration = 200
		view.show = false
		await scene.untilRendered()
		await advance(scene, 100)
		expect(child.worldOpacity).toBeCloseTo(0.5)
		view.show = true
		await scene.untilRendered()
		expect(view.children[0]).toBe(child)
		await advance(scene, 100)
		expect(child.worldOpacity).toBe(1)
		view.show = false
		await scene.untilRendered()
		await advance(scene, 200)
		await scene.transitions.untilEnd()
		expect(child.attached).toBe(false)
		expect(view.ended).toHaveBeenCalledOnce()
		view.show = true
		await scene.untilRendered()
		expect(view.children[0]).not.toBe(child)
		scene.dispose()
	})

	test('same-scene moves preserve playback and immediate removal skips part callbacks', async () => {
		let scene = manualScene()
		let group = new PaintGroup()
		let rect = new Rect()
		let binding = new PaintTransitionBinding(rect, null)
		binding.update(fade(TIMING))
		scene.root.append(group, rect)
		binding.afterConnectCallback(DIRECT_PART_CHANGE)
		let connect = vi.spyOn(binding, 'afterConnectCallback')
		let disconnect = vi.spyOn(binding, 'beforeDisconnectCallback')

		await scene.untilRendered()
		await advance(scene, 50)
		group.appendChild(rect)
		expect(rect.worldOpacity).toBeCloseTo(0.5)
		await advance(scene, 10)
		expect(rect.worldOpacity).toBeCloseTo(0.6)

		rect.remove()
		expect(scene.transitions.running).toBe(false)
		scene.mount(rect)
		await scene.untilRendered()
		expect(rect.attached).toBe(true)
		expect(rect.worldOpacity).toBe(1)
		expect(connect).not.toHaveBeenCalled()
		expect(disconnect).not.toHaveBeenCalled()

		binding.dispose()
		scene.dispose()
	})

	test('detaching a subtree cancels retained and running effects on the same element', async () => {
		class Binding extends PaintTransitionBinding {

			/** Returns a spy that records cancellation even after the effect leaves the scene clock. */
			watchCancellation() {
				return vi.spyOn(this.transition, 'cancel')
			}
		}

		let scene = manualScene()
		let group = new PaintGroup()
		let rect = new Rect()
		group.appendChild(rect)
		scene.mount(group)

		let fast = new Binding(rect, null, ['leave'])
		let slow = new Binding(rect, null, ['leave'])
		fast.update(fade(TIMING))
		slow.update(fly({...TIMING, duration: 200, x: 30}))
		fast.afterConnectCallback(DIRECT_PART_CHANGE)
		slow.afterConnectCallback(DIRECT_PART_CHANGE)

		let first = fast.beforeDisconnectCallback(DIRECT_PART_CHANGE)
		let second = slow.beforeDisconnectCallback(DIRECT_PART_CHANGE)
		let imperative = new Transition(rect).enter(fade({...TIMING, duration: 200}))
		await scene.untilRendered()
		await advance(scene, 100)
		await first
		expect(rect.worldOpacity).toBe(0)
		expect(rect.worldTransform.e).toBe(15)

		let retained = fast.watchCancellation()
		let active = slow.watchCancellation()
		group.remove()
		expect(retained).toHaveBeenCalledOnce()
		expect(active).toHaveBeenCalledOnce()
		expect(await imperative).toBe(false)
		await second
		expect(scene.transitions.running).toBe(false)

		fast.dispose()
		slow.dispose()
		retained.mockClear()
		active.mockClear()
		scene.mount(group)
		await scene.untilRendered()
		expect(rect.worldOpacity).toBe(1)
		expect(rect.worldTransform.e).toBe(0)
		scene.dispose()
		expect(retained).not.toHaveBeenCalled()
		expect(active).not.toHaveBeenCalled()
	})

	test('a new phase started during cleanup survives the interrupted phase', async () => {
		let scene = manualScene()
		let rect = new Rect(10, 10)
		scene.mount(rect)
		let controller = new Transition(rect)
		let cleanup = vi.fn(() => controller.leave(fade(TIMING)))
		let entering = controller.enter(frameRange({...TIMING, cleanup, perFrame() {}}))
		await scene.untilRendered()
		scene.transitions.cancel()
		expect(await entering).toBe(false)
		await scene.untilRendered()
		await advance(scene, 50)
		expect(rect.worldOpacity).toBeCloseTo(0.5)
		rect.remove()
		expect(controller.running).toBe(false)
		expect(cleanup).toHaveBeenCalledOnce()
		scene.dispose()
	})

	test('releasing a retained frame unregisters the controller before a later detach', async () => {
		let scene = manualScene()
		let rect = new Rect(10, 10)
		scene.mount(rect)
		let controller = new Transition(rect, true)
		let cancelled = vi.spyOn(controller, 'cancel')
		let leaving = controller.leave(fade(TIMING))
		await scene.untilRendered()
		await advance(scene, 100)
		expect(await leaving).toBe(true)
		expect(rect.worldOpacity).toBe(0)

		controller.cancel()
		await scene.untilRendered()
		expect(rect.worldOpacity).toBe(1)
		rect.remove()
		expect(cancelled).toHaveBeenCalledOnce()
		scene.dispose()
	})

	test('restoring a cached branch cancels leave when its provider returns no enter effect', async () => {
		class View extends PaintComponent {

			/** Whether the branch is visible. Only the outgoing branch supplies a transition. */
			show = true

			protected override render() {
				return paint`
					<lu:if ${this.show} cache>
						<Rect :transition=${() => this.show ? null : fade(TIMING)} />
					</lu:if>
				`
			}
		}

		let scene = manualScene()
		let view = new View()
		scene.mount(view)
		await scene.untilRendered()
		let rect = view.children[0]

		view.show = false
		await scene.untilRendered()
		await advance(scene, 50)
		expect(rect.worldOpacity).toBeCloseTo(0.5)
		view.show = true
		await scene.untilRendered()
		expect(scene.transitions.running).toBe(false)
		await scene.transitions.untilEnd()
		expect(view.children[0]).toBe(rect)
		expect(rect.attached).toBe(true)
		expect(rect.worldOpacity).toBe(1)
		scene.dispose()
	})

	test('template leave skips a descendant disposed by an earlier leave getter', async () => {
		let scene = manualScene()
		let group = new PaintGroup()
		let child = new Rect()
		group.appendChild(child)
		scene.mount(group)

		let parent = new PaintTransitionBinding(group, null, ['leave'])
		let descendant = new PaintTransitionBinding(child, null, ['global', 'leave'])
		let effect = vi.fn(() => fade(TIMING))
		descendant.update(effect)
		parent.update(() => {
			descendant.dispose()
			return fade(TIMING)
		})

		let template = new PaintTemplateMaker(() => ({
			roots: [group],
			parts: [parent, PartPositionType.DirectChildNode, descendant, PartPositionType.Normal],
		})).make(null)
		template.afterConnectCallback(DIRECT_PART_CHANGE)
		await scene.untilRendered()

		let first = template.leave()
		let second = template.leave()
		await scene.untilRendered()
		expect(group.attached).toBe(true)
		expect(effect).not.toHaveBeenCalled()

		await advance(scene, 100)
		await Promise.all([first, second])
		expect(group.attached).toBe(false)
		template.dispose()
		scene.dispose()
	})

	test('unmounting during a template leave cancels the root and global child effects', async () => {
		let scene = manualScene()
		let view = new CachedView()
		scene.mount(view)
		await scene.untilRendered()
		await advance(scene, 100)
		let group = view.children[0] as PaintGroup
		view.show = false
		await scene.untilRendered()
		expect(group.attached).toBe(true)
		await advance(scene, 50)
		expect(group.worldOpacity).toBeCloseTo(0.5)
		expect(group.children[1].worldTransform.a).toBeCloseTo(0.5)
		scene.unmount(view)
		expect(group.attached).toBe(false)
		expect(scene.transitions.running).toBe(false)
		scene.mount(view)
		await scene.transitions.untilEnd()
		expect(view.attached).toBe(true)
		expect(view.ended).not.toHaveBeenCalled()
		scene.dispose()
		expect(scene.transitions.running).toBe(false)
	})

	test('releases ready and late effects after a sibling fails to prepare', async () => {
		for (let asynchronous of [false, true]) {
			let scene = manualScene()
			let rect = new Rect()
			scene.mount(rect)
			let ready = Promise.withResolvers<void>()
			let cleanup = vi.fn()
			let lateCleanup = vi.fn()
			let late = Transition.define(async () => {
				await ready.promise
				return {perFrame() {}, cleanup: lateCleanup}
			})
			let error = new Error('Preparation failed')
			let broken = Transition.define(() => {
				if (asynchronous) {
					return Promise.reject(error)
				}
				throw error
			})

			let failed = Promise.withResolvers<unknown>()
			scene.$updater.onFailure = failed.resolve
			let entering = new Transition(rect).enter([frameRange({perFrame() {}, cleanup}), late(), broken()])
			expect(await entering).toBe(false)
			expect(await failed.promise).toBe(error)
			expect(cleanup).toHaveBeenCalledOnce()
			ready.resolve()
			await scene.untilRendered()
			expect(lateCleanup).toHaveBeenCalledOnce()
			scene.dispose()
		}
	})

	test('a rejected preparation cannot fail the frame after cancellation or reversal', async () => {
		for (let cancel of [false, true]) {
			let scene = manualScene()
			let rect = new Rect()
			scene.mount(rect)
			let controller = new Transition(rect)
			let ready = Promise.withResolvers<never>()
			let delayed = Transition.define(() => ready.promise)
			let first = controller.enter(delayed())
			await scene.untilRendered()

			if (cancel) {
				controller.cancel()
			}

			let next = controller.leave(fade(TIMING))
			await scene.untilRendered()
			expect(await first).toBe(false)

			ready.reject(new Error('obsolete'))
			await Promise.resolve()
			await Promise.resolve()
			await scene.untilRendered()
			await advance(scene, TIMING.duration)
			expect(await next).toBe(true)
			scene.dispose()
		}
	})

	test('prepares asynchronous effects without flashing and ignores stale completions', async () => {
		let scene = manualScene()
		let rect = new Rect()
		scene.mount(rect)
		let controller = new Transition(rect)
		let ready = Promise.withResolvers<void>()
		let cleanup = vi.fn()
		let delayed = Transition.define(async () => {
			await ready.promise
			return {perFrame: () => ({opacity: 0.25}), cleanup}
		})
		let first = controller.enter(delayed())
		await scene.untilRendered()
		expect(rect.worldOpacity).toBe(0)
		controller.cancel()
		ready.resolve()
		expect(await first).toBe(false)
		await scene.untilRendered()
		expect(rect.worldOpacity).toBe(1)
		expect(cleanup).toHaveBeenCalledOnce()
		scene.dispose()
	})

	test('observes split phase modifiers, zero duration and disabled scenes', async () => {
		class Split extends PaintComponent {

			/** Whether the template includes the direct root with a local leave transition. */
			show = true

			protected override render() {
				return this.show ? paint`
					<Rect :transition.enter=${fade({duration: 0})}
						:transition.leave.local=${fly({...TIMING, x: 30})} />
				` : null
			}
		}

		let scene = manualScene()
		let view = new Split()
		scene.mount(view)
		await scene.untilRendered()
		expect(scene.transitions.running).toBe(false)
		let child = view.children[0]
		view.show = false
		await scene.untilRendered()
		await advance(scene, 50)
		expect(child.worldTransform.e).toBe(15)
		scene.transitions.enabled = false
		await scene.transitions.untilEnd()
		expect(child.attached).toBe(false)
		scene.mount(child)
		expect(scene.transitions.running).toBe(false)
		scene.dispose()
	})

	test('automatically advances the scene and updates a shared pattern in both consumers', async () => {
		let left = new PaintScene(new MemoryRenderer())
		let right = new PaintScene(new MemoryRenderer())
		let tile = new Rect(4, 5)
		let pattern = new Pattern(tile)
		left.mount(new Rect(20, 20, pattern))
		right.mount(new Rect(20, 20, pattern))
		await Promise.all([left.untilRendered(), right.untilRendered()])
		let before = pattern.version
		let run = new Transition(tile)
		expect(await run.enter(fade({duration: 10}))).toBe(true)
		await Promise.all([left.untilRendered(), right.untilRendered()])
		expect(pattern.version).toBeGreaterThan(before)
		expect(tile.worldOpacity).toBe(1)
		expect(tile.scene?.transitions.running).toBe(false)
		left.dispose()
		right.dispose()
	})
})


describe('Transition range ownership', () => {
	test('unmounting an ancestor releases leaving children before a cached wrapper reconnects', async () => {
		class Wrapper extends PaintComponent {
			show = true

			protected override render() {
				return paint`
					<PaintGroup>
						<lu:if ${this.show}>
							<Rect :transition.leave=${fade(TIMING)} />
						</lu:if>
						<Rect />
					</PaintGroup>
				`
			}
		}

		let scene = manualScene()
		let view = new Wrapper()
		scene.mount(view)
		await scene.untilRendered()
		let group = view.children[0] as PaintGroup
		let [leaving, stable] = group.children
		view.show = false
		await scene.untilRendered()
		await advance(scene, 50)
		expect(leaving.worldOpacity).toBeCloseTo(0.5)
		view.remove()
		expect(leaving.parent).toBeNull()
		scene.mount(view)
		await scene.transitions.untilEnd()
		expect(group.children).toHaveLength(1)
		expect(group.children[0]).toBe(stable)
		scene.dispose()
	})

	test('a projected global leave can be reversed without replacing its caller-owned target', async () => {
		class Outlet extends PaintComponent {
			protected override render() {
				return paint`<slot />`
			}
		}

		class Caller extends PaintComponent {
			show = true

			protected override render() {
				return paint`
					<lu:if ${this.show} cache>
						<Outlet>
							<Rect :transition.global=${fade(TIMING)} />
						</Outlet>
					</lu:if>
				`
			}
		}

		let scene = manualScene()
		let caller = new Caller()
		scene.mount(caller)
		await scene.untilRendered()
		let outlet = caller.children[0] as Outlet
		let projected = outlet.children[0]
		await advance(scene, 100)
		caller.show = false
		await scene.untilRendered()
		await advance(scene, 50)
		expect(projected.worldOpacity).toBeCloseTo(0.5)
		caller.show = true
		await scene.untilRendered()
		await advance(scene, 50)
		expect(caller.children[0]).toBe(outlet)
		expect(outlet.children[0]).toBe(projected)
		expect(projected.worldOpacity).toBe(1)
		scene.dispose()
	})
})


test('a deferred renderer sees the final detach and settled layout only once', async () => {
	let scene = manualScene()
	let main = new MemoryRenderer()
	let minimap = new MemoryRenderer()
	scene.addRenderer(main)
	scene.addRenderer(minimap, {deferDuringTransitions: true})
	let view = new DirectView()
	scene.mount(view)
	await scene.untilRendered()
	expect(minimap.frames).toHaveLength(0)
	await advance(scene, 100)
	await scene.transitions.untilEnd()
	let child = view.children[0] as Rect
	let id = minimap.getGraphicId(child)
	expect(minimap.frames).toHaveLength(1)

	view.show = false
	await scene.untilRendered()
	await advance(scene, 50)
	expect(child.attached).toBe(true)
	expect(minimap.frames).toHaveLength(1)
	scene.transitions.advance(50)
	expect(scene.transitions.running).toBe(false)
	expect(scene.transitions.$pending).toBe(true)
	await scene.transitions.untilEnd()
	expect(scene.transitions.$pending).toBe(false)
	expect(child.attached).toBe(false)
	expect(minimap.frames).toHaveLength(2)
	expect(minimap.frames[1]).toEqual({changed: [], removed: [id]})
	expect(main.frames.length).toBeGreaterThan(2)
	scene.dispose()
})
