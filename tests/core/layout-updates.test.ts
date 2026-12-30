import './setup'
import {Box, Matrix} from 'ff-kit'
import {describe, expect, test, vi} from 'vitest'
import {Column, Contain, Stack, MemoryRenderer, PaintComment, PaintGroup, PaintScene, Rect, Row, Text, Transition, fly} from '../../out/index.js'


test('keep both placement and measured bounds across an interrupted arrangement', async () => {
	let scene = new PaintScene()
	let first = new Rect(3, 4)
	let second = new Rect(4, 6)
	let group = new PaintGroup()
	group.append(first, second)
	scene.root.append(group)
	await scene.untilRendered()

	let update = vi.spyOn(first, '$updateBounds')
	vi.spyOn(group, '$arrange').mockImplementationOnce(() => {
		second.width = 15
	})
	first.invalidateArrangement()
	first.width = 7
	group.invalidateLayout()
	await scene.untilRendered()

	expect(update).toHaveBeenCalledTimes(1)
	expect(first.localBox?.width).toBe(7)
	expect(group.localBox?.width).toBe(15)
	scene.dispose()
})


test('merge new allocation work with the initial groups in preorder', async () => {
	let scene = new PaintScene()
	let a = new PaintGroup()
	let b = new PaintGroup()
	let child = new PaintGroup()
	let nested = new PaintGroup()
	child.append(nested)
	a.append(child)
	scene.root.append(a, b)
	await scene.untilRendered()

	let order: string[] = []
	vi.spyOn(a, '$arrange').mockImplementation(() => {
		order.push('a')
		child.invalidateArrangement()
	})
	vi.spyOn(child, '$arrange').mockImplementation(() => {
		order.push('child')
		nested.invalidateArrangement()
	})
	vi.spyOn(nested, '$arrange').mockImplementation(() => { order.push('nested') })
	vi.spyOn(b, '$arrange').mockImplementation(() => { order.push('b') })

	b.invalidateArrangement()
	a.invalidateArrangement()
	await scene.untilRendered()
	expect(order).toEqual(['a', 'child', 'nested', 'b'])
	scene.dispose()
})


test('arrange measured groups in tree order even when leaves change in reverse order', async () => {
	let scene = new PaintScene()
	let groups = Array.from({length: 4}, () => new PaintGroup())
	let leaves = groups.map(group => {
		let rect = new Rect(1, 1)
		group.append(rect)
		return rect
	})
	scene.root.append(...groups)
	await scene.untilRendered()

	let order: number[] = []
	for (let [index, group] of groups.entries()) {
		vi.spyOn(group, '$arrange').mockImplementation(() => { order.push(index) })
	}
	for (let leaf of leaves.reverse()) {
		leaf.width = 12
	}
	await scene.untilRendered()
	expect(order).toEqual([0, 1, 2, 3])
	expect(scene.root.localBox?.width).toBe(12)
	scene.dispose()
})


test('reuse measurement order only when placement adds no bounds work', async () => {
	let scene = new PaintScene()
	let a = new Rect(1, 1)
	let b = new Rect(1, 1)
	let other = new PaintGroup()
	other.append(b)
	scene.root.append(a, other)
	await scene.untilRendered()

	let updated = vi.spyOn(other, '$updateBounds')
	a.width = 4
	await scene.untilRendered()
	expect(updated).not.toHaveBeenCalled()

	a.width = 6
	b.$setLayoutOffset(20, 0)
	await scene.untilRendered()
	expect(updated).toHaveBeenCalledOnce()
	expect(scene.root.localBox?.right).toBe(21)
	scene.dispose()
})


test('coalesce consecutive geometry writes until a query or a scheduled measurement', async () => {
	let scene = new PaintScene()
	let rect = new Rect(1, 1)
	scene.mount(rect)
	await scene.untilRendered()
	let invalidate = vi.spyOn(scene.$updater, 'invalidate')
	rect.width = 2
	rect.height = 3
	expect(invalidate).toHaveBeenCalledOnce()
	expect(scene.root.measuredBox?.width).toBe(2)
	rect.width = 4
	expect(scene.root.measuredBox?.width).toBe(4)
	rect.height = 5
	await scene.untilRendered()
	expect(rect.localBox?.height).toBe(5)
	rect.height = 6
	await scene.untilRendered()
	expect(rect.localBox?.height).toBe(6)
	scene.dispose()
})


test('a custom measurement can expand a single child without mutating its box', () => {
	/** Add a border to the natural measurement. */
	class Border extends PaintGroup {
		protected override measure() {
			let box = super.measure()
			if (box) {
				box.width += 2
			}
			return box
		}
	}

	let group = new Border()
	let rect = new Rect(5, 8)
	group.append(rect)
	expect(group.measuredBox?.width).toBe(7)
	expect(rect.measuredBox?.width).toBe(5)
	rect.setTranslation(4, 6)
	expect(group.measuredBox).toEqual(new Box(4, 6, 7, 8))
})


test('a sole child uses normalized bounds even without a transform', async () => {
	let scene = new PaintScene()
	let child = new Rect(-4, -2)
	scene.mount(child)
	await scene.untilRendered()
	expect(scene.root.localBox).toEqual(new Box(-4, -2, 4, 2))
	expect(scene.root.targetLocalBox).toEqual(scene.root.measuredBox)

	child.width = 3
	await scene.untilRendered()
	expect(scene.root.localBox).toEqual(new Box(0, -2, 3, 2))
	scene.dispose()
})


test('a transform-only batch does not hide visibility or opacity in the next pass', async () => {
	let scene = new PaintScene()
	let a = new Rect(2, 3)
	let b = new Rect(4, 5)
	scene.root.append(a, b)
	await scene.untilRendered()
	a.setTranslation(1, 2)
	b.setTranslation(8, 1)
	await scene.untilRendered()

	a.setTranslation(3, 4)
	b.visible = false
	a.opacity = 0.25
	await scene.untilRendered()
	expect(a.worldTransform.e).toBe(3)
	expect(a.worldOpacity).toBe(0.25)
	expect(b.worldVisible).toBe(false)
	scene.dispose()
})


test('world updates preserve sibling order and merge nested roots after a leaf batch', async () => {
	let scene = new PaintScene()
	let group = new PaintGroup()
	let nodes = [new Rect(2, 3), new Rect(4, 1), new Rect(3, 4)]
	group.append(...nodes)
	scene.mount(group)
	await scene.untilRendered()

	let order: number[] = []
	for (let [i, node] of nodes.entries()) {
		let update = node.$updateWorld.bind(node)
		vi.spyOn(node, '$updateWorld').mockImplementation(flags => {
			order.push(i)
			update(flags)
		})
	}

	nodes[2].setTranslation(3, 0)
	nodes[0].setTranslation(1, 0)
	await scene.untilRendered()
	expect(order).toEqual([0, 2])
	order.length = 0

	nodes[1].setTranslation(2, 0)
	group.setTranslation(5, 0)
	await scene.untilRendered()
	expect(order).toEqual([0, 1, 2])
	expect(nodes.map(node => node.worldTransform.e)).toEqual([6, 7, 8])
	scene.dispose()
})


test('dense translations queue their parent once and reopen after a synchronous read', async () => {
	let scene = new PaintScene()
	let nodes = Array.from({length: 512}, () => new Rect(2, 2))
	scene.root.append(...nodes)
	await scene.untilRendered()
	let invalidate = vi.spyOn(scene.root, 'invalidateLayout')
	for (let [index, node] of nodes.entries()) {
		node.transform = Matrix.i().translate(index + 1, 0)
	}
	expect(invalidate).toHaveBeenCalledOnce()
	expect(scene.root.measuredBox?.right).toBe(514)
	nodes[0].transform = Matrix.i().translate(600, 0)
	expect(invalidate).toHaveBeenCalledTimes(2)
	await scene.untilRendered()
	expect(scene.root.localBox?.right).toBe(602)
	scene.dispose()
})


describe('Incremental layout', () => {
	for (let Type of [PaintGroup, Row, Stack]) {
		test(Type.name + ' refreshes all ancestor measurements after a synchronous read', async () => {
			let scene = new PaintScene()
			let outer = new PaintGroup()
			let group = new Type()
			let rect = new Rect(10, 5)
			group.append(rect)
			outer.append(group)
			scene.mount(outer)
			await scene.untilRendered()

			rect.width = 20
			expect(scene.root.measuredBox?.width).toBe(20)
			rect.width = 30
			expect(scene.root.measuredBox?.width).toBe(30)

			rect.width = 40
			expect(scene.root.measureFor({})?.width).toBe(40)
			rect.width = 50
			expect(scene.root.measureFor({})?.width).toBe(50)

			expect(scene.root.intrinsicSizes.maxWidth).toBe(50)
			rect.width = 60
			expect(scene.root.intrinsicSizes.maxWidth).toBe(60)
			await scene.untilRendered()
			expect(scene.root.localBox?.width).toBe(60)
			scene.dispose()
		})

		test(Type.name + ' invalidates the parent block once for sibling changes', async () => {
			let scene = new PaintScene()
			let group = new Type()
			let first = new Rect(10, 5)
			let second = new Rect(2, 5)
			group.append(first, second)
			scene.root.append(group, ...Array.from({length: 255}, () => new Rect(1, 1)))
			await scene.untilRendered()

			let invalidate = vi.spyOn(scene.root, '$invalidateChildBlock')
			first.width = 30
			second.width = 4
			expect(invalidate).toHaveBeenCalledTimes(1)
			await scene.untilRendered()

			let width = Type === Row ? 34 : 30
			expect(scene.root.measuredBox?.width).toBe(width)
			expect(scene.root.localBox?.width).toBe(width)
			expect(scene.root.targetLocalBox?.width).toBe(width)
			scene.dispose()
		})
	}

	test('only parents using authored translations remeasure their footprint', async () => {
		for (let Type of [PaintGroup, Contain, Row, Stack]) {
			let scene = new PaintScene()
			let parent = new Type()
			let rect = new Rect(10, 5)
			parent.append(new Rect(2, 3), rect)
			scene.mount(parent)
			await scene.untilRendered()
			let measure = vi.spyOn(rect, '$measure')
			let layout = vi.spyOn(parent, '$measure')
			let box = rect.localBox
			rect.transform = Matrix.i().translate(20, 0)
			await scene.untilRendered()
			let moves = Type === PaintGroup || Type === Contain
			expect(layout).toHaveBeenCalledTimes(moves ? 1 : 0)
			expect(parent.measuredBox?.width).toBe(moves ? 30 : Type === Row ? 12 : 10)
			expect(rect.localBox).toBe(box)
			rect.transform = Matrix.i().scale(2)
			await scene.untilRendered()
			expect(parent.measuredBox?.width).toBe(Type === Row ? 22 : 20)
			expect(measure).not.toHaveBeenCalled()
			scene.dispose()
		}
	})

	test('detached groups retain child measurement while updating translated bounds', () => {
		let group = new PaintGroup()
		let rect = new Rect(3, 4)
		group.append(rect)
		expect(group.measuredBox?.x).toBe(0)
		let box = rect.measuredBox
		rect.transform = Matrix.i().translate(12, 6)
		expect(group.measuredBox?.x).toBe(12)
		expect(rect.measuredBox).toBe(box)
	})

	test('large groups invalidate natural and animated ranges independently', async () => {
		let scene = new PaintScene()
		scene.transitions.manual = true
		let group = new PaintGroup()
		let nodes = Array.from({length: 320}, (_, i) => {
			let rect = new Rect(2, 3)
			rect.transform = Matrix.i().translate(i, 0)
			return rect
		})
		group.append(...nodes)
		group.insertBefore(new PaintComment(), nodes[3])
		scene.mount(group)
		await scene.untilRendered()

		let transforms = vi.spyOn(Box.prototype, 'unionTransformedBoxSelf')
		nodes[63].width = 400
		await scene.untilRendered()
		let count = transforms.mock.calls.length
		transforms.mockRestore()
		// Only one block needs transforms. The scene root copies its single child.
		expect(count).toBe(32)
		expect(group.measuredBox?.right).toBe(463)
		expect(group.localBox?.right).toBe(463)

		nodes[63].layout = {shift: {x: 5, y: 0}}
		let done = new Transition(nodes[63]).enter(fly({x: 20, duration: 100, easing: 'linear'}))
		await scene.untilRendered()
		scene.transitions.advance(50)
		await scene.untilRendered()
		expect(group.measuredBox?.right).toBe(463)
		expect(group.targetLocalBox?.right).toBe(468)
		expect(group.localBox?.right).toBe(478)
		scene.transitions.finish()
		await done
		await scene.untilRendered()
		expect(group.localBox?.right).toBe(468)

		group.prepend(nodes[63])
		nodes[63].width = 10
		await scene.untilRendered()
		expect(group.localBox?.right).toBe(321)
		group.replaceChildren(nodes.slice(0, 12))
		await scene.untilRendered()
		expect(group.localBox?.right).toBe(13)
		scene.dispose()
	})

	test('a shift is applied after placement without remeasuring or moving siblings', async () => {
		let row = new Row()
		let scene = new PaintScene()
		let a = new Rect(10, 10)
		let b = new Rect(10, 20)
		a.transform = Matrix.i().scaleSelf(2, 2)
		row.append(a, b)
		scene.mount(row)
		await scene.untilRendered()
		let measure = vi.spyOn(row, '$measure')
		let arrange = vi.spyOn(row, '$arrange')
		let update = vi.spyOn(b, '$updateWorld')
		a.layout = {shift: {x: -5, y: 12}}
		await scene.untilRendered()
		expect(a.layoutOffset).toEqual({x: 0, y: 0})
		expect(a.worldBox).toEqual({x: -5, y: 12, width: 20, height: 20})
		expect(b.worldBox?.x).toBe(20)
		expect(row.layoutBox).toEqual({x: 0, y: 0, width: 30, height: 20})
		expect(row.localBox).toEqual({x: -5, y: 0, width: 35, height: 32})
		expect(measure).not.toHaveBeenCalled()
		expect(arrange).not.toHaveBeenCalled()
		expect(update).not.toHaveBeenCalled()
		a.layout = null
		await scene.untilRendered()
		expect(row.localBox).toEqual(row.layoutBox)
		scene.dispose()
	})

	test('justify only arranges, comments and attaching renderers preserve measurement', async () => {
		let row = new Row()
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let a = new Rect(4, 4)
		row.width = 20
		row.append(a)
		scene.mount(row)
		await scene.untilRendered()
		let measure = vi.spyOn(row, '$measure')
		let arrange = vi.spyOn(row, '$arrange')
		row.justifyContent = 'center'
		await scene.untilRendered()
		expect(a.worldBox?.x).toBe(8)
		expect(arrange).toHaveBeenCalledTimes(1)
		row.prepend(new PaintComment())
		scene.addRenderer(new MemoryRenderer())
		await scene.untilRendered()
		expect(measure).not.toHaveBeenCalled()
		expect(arrange).toHaveBeenCalledTimes(1)
		expect(renderer.frames).toHaveLength(2)
		scene.dispose()
	})

	test('a fixed frame stops measurement while overflow reaches the outer bounds', async () => {
		let scene = new PaintScene()
		let outer = new Column()
		let frame = new Row()
		frame.width = 30
		frame.height = 20
		let inside = new Rect(10, 10)
		let next = new Rect(10, 10)
		frame.append(inside)
		outer.append(frame, next)
		scene.mount(outer)
		await scene.untilRendered()
		let measure = vi.spyOn(outer, '$measure')
		let arrange = vi.spyOn(outer, '$arrange')
		inside.height = 45
		await scene.untilRendered()
		expect(measure).not.toHaveBeenCalled()
		expect(arrange).not.toHaveBeenCalled()
		expect(next.worldBox?.y).toBe(20)
		expect(outer.localBox?.height).toBe(45)
		expect(outer.layoutBox?.height).toBe(30)
		scene.dispose()
	})

	test('allocations reach previously clean descendants and reset on a same-scene move', async () => {
		let scene = new PaintScene()
		let group = new PaintGroup()
		let first = new Column()
		let second = new Column()
		let third = new Row()
		let text = new Text('abcdefgh')
		text.measurer = value => ({width: value.length * 5})
		text.layout = {grow: 1}
		first.width = 20
		first.append(second)
		second.append(third)
		third.append(text)
		scene.root.append(first, group)
		await scene.untilRendered()
		expect(text.lines).toHaveLength(2)
		let measure = vi.spyOn(text, '$measure')
		let arrange = vi.spyOn(third, '$arrange')
		first.width = 10
		await scene.untilRendered()
		expect(text.lines).toHaveLength(4)
		expect(measure).not.toHaveBeenCalled()
		expect(arrange).toHaveBeenCalledTimes(1)
		group.append(text)
		await scene.untilRendered()
		expect(text.lines).toHaveLength(1)
		expect(text.layout).toEqual({grow: 1})
		expect(text.layoutOffset).toEqual({x: 0, y: 0})
		scene.dispose()
	})

	test('a simultaneous resize escapes a previously queued fixed boundary', async () => {
		let scene = new PaintScene()
		let outer = new Column()
		let frame = new Row()
		frame.width = 20
		frame.height = 20
		let inside = new Rect(10, 10)
		let next = new Rect(10, 10)
		frame.append(inside)
		outer.append(frame, next)
		scene.mount(outer)
		await scene.untilRendered()
		inside.width = 12
		frame.height = 40
		await scene.untilRendered()
		expect(next.worldBox?.y).toBe(40)
		expect(outer.layoutBox?.height).toBe(50)
		scene.dispose()
	})
})
