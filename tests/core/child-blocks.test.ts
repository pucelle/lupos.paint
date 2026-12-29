import './setup'
import {Box, Matrix} from 'ff-kit'
import {expect, test, vi} from 'vitest'
import {PaintComment, PaintGroup, PaintNode, PaintScene, Rect} from '../../out/index.js'
import {childBlockIndex, ChildBlocks, unionBlocks} from '../../out/core/nodes/child-blocks.js'


test('only the affected range and its ancestors are rebuilt across multiple levels', () => {
	let count = 262145
	let blocks = new ChildBlocks<Box | null>(count)
	let measure = vi.fn((start: number, end: number) => new Box(start, 0, end - start, 1))
	let merge = vi.fn(unionBlocks)
	let box = unionBlocks(blocks.update(measure, merge))
	expect(box?.right).toBe(count)
	expect(blocks.values).toHaveLength(8193)
	let first = blocks.values[0]
	measure.mockClear()
	merge.mockClear()
	blocks.invalidate(8192)
	blocks.invalidate(8192)
	let top = blocks.update(() => null, merge)
	expect(unionBlocks(top)?.right).toBe(count - 1)
	expect(top).toHaveLength(9)
	expect(merge).toHaveBeenCalledTimes(2)
	expect(blocks.values[0]).toBe(first)
	blocks.update(measure, merge)
	expect(measure).not.toHaveBeenCalled()
	expect(merge).toHaveBeenCalledTimes(2)
})


test('scattered writes preserve clean blocks while dense writes rebuild in order', () => {
	let group = new PaintGroup()
	let nodes = Array.from({length: 256}, () => new Rect())
	group.append(...nodes)
	let blocks = new ChildBlocks<Box | null>(nodes.length)
	let measure = vi.fn((start: number, end: number) => new Box(start, 0, end - start, 1))
	blocks.update(measure, unionBlocks)
	measure.mockClear()

	for (let i = 0; i < 224; i += 32) {
		blocks.invalidateChild(nodes, nodes[i])
	}
	blocks.update(measure, unionBlocks)
	expect(measure).toHaveBeenCalledTimes(7)
	measure.mockClear()

	for (let i = 0; i < 224; i++) {
		blocks.invalidateChild(nodes, nodes[i])
	}
	blocks.update(measure, unionBlocks)
	expect(measure.mock.calls.map(args => args[0])).toEqual([0, 32, 64, 96, 128, 160, 192, 224])
	measure.mockClear()
	expect(blocks.getCached(32)?.x).toBe(32)
	blocks.invalidateRange(64, 63)
	expect(blocks.getCached(32)).toBeUndefined()
	blocks.update(measure, unionBlocks)
	expect(measure.mock.calls).toEqual([[32, 64], [64, 96]])
	blocks.invalidateRange(0, 255)
	expect(blocks.getCached(32)).toBeUndefined()
})


test('reuse a leaf hint across ranges and validate it after a move or resize', () => {
	let group = new PaintGroup()
	let nodes = Array.from({length: 257}, () => new Rect())
	group.append(...nodes)
	let blocks = new ChildBlocks<number>(nodes.length)
	blocks.update(start => start, () => 0)
	let hint = blocks.invalidateChild(group.children, nodes[255])
	expect(hint).toBe(7)
	expect(blocks.invalidateChild(group.children, nodes[240], hint)).toBe(7)
	group.prepend(nodes[240])
	expect(blocks.invalidateChild(group.children, nodes[240], hint)).toBe(0)
	expect(blocks.invalidateChild(group.children, nodes[256], 90)).toBe(8)
	expect(blocks.values[1]).toBe(32)
})


test('wide groups match direct unions through sparse edits, dense changes and reparenting', async () => {
	let scene = new PaintScene()
	let left = new PaintGroup()
	let right = new PaintGroup()
	let nodes = Array.from({length: 320}, (_, i) => {
		let rect = new Rect(4, 3)
		rect.transform = Matrix.i().translate(i, i % 5)
		return rect
	})
	left.append(...nodes)
	right.append(...Array.from({length: 260}, () => new Rect(1, 1)))
	scene.root.append(left, right)

	/** Use fresh child corners independently of the block hierarchy. */
	async function verify() {
		await scene.untilRendered()
		for (let group of [left, right]) {
			let natural = Box.empty()
			let placed = Box.empty()
			for (let child of group.children) {
				natural.unionSelf(child.transform.transformBox(child.measuredBox!))
				placed.unionSelf(child.$placedTransform().transformBox(child.localBox!))
			}
			expect(group.measuredBox).toEqual(natural)
			expect(group.localBox).toEqual(placed)
			expect(group.targetLocalBox).toEqual(placed)
		}
	}

	await verify()
	nodes[319].transform = Matrix.i().translate(-90, 12)
	nodes[31].width = 500
	nodes[32].layout = {shift: {x: 120, y: -5}}
	await verify()
	left.insertBefore(nodes[31], nodes[35])
	nodes[31].width = 2
	await verify()
	right.append(nodes[319])
	left.prepend(new PaintComment())
	left.append(nodes[32])
	await verify()
	for (let i = 0; i < 300; i++) {
		nodes[i].transform = new Matrix(0, 1, -1, 0, i, i % 13)
	}
	await verify()
	nodes[30].transform = Matrix.i().translate(-300, 1)
	await verify()
	scene.dispose()
})


test('wide lists reuse element positions and validate them after edits and moves', () => {
	let group = new PaintGroup()
	let rects = Array.from({length: 320}, () => new Rect(1, 1))
	group.append(...rects)
	let child = rects[63]
	group.prepend(new PaintComment())
	expect(childBlockIndex(group.children, child)).toBe(1)
	let compare = vi.spyOn(PaintNode, 'compareTreeOrder')
	try {
		expect(childBlockIndex(group.children, child)).toBe(1)
		expect(compare).not.toHaveBeenCalled()
	}
	finally {
		compare.mockRestore()
	}

	group.prepend(new Rect(1, 1))
	expect(childBlockIndex(group.children, child)).toBe(2)
	group.append(child)
	expect(childBlockIndex(group.children, child)).toBe(10)
	let other = new PaintGroup()
	other.append(child, ...rects.slice(64))
	expect(childBlockIndex(other.children, child)).toBe(0)
})
