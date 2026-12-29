import './setup'
import {Box, Matrix, Point, Vector} from 'ff-kit'
import {describe, expect, test, vi} from 'vitest'
import {MemoryRenderer, PaintComment, PaintGroup, PaintNode, PaintScene, Rect} from '../../out/index.js'


/** Distinguish a typed ancestor from an ordinary nested group. */
class Branch extends PaintGroup {}


describe('Paint tree queries', () => {
	test('finds typed ancestors from elements and structural markers', () => {
		let branch = new Branch()
		let group = new PaintGroup()
		let marker = new PaintComment()
		let leaf = new Rect(2, 3)
		branch.append(group)
		group.append(marker, leaf)

		let found: Branch | null = leaf.closest(Branch)
		expect(found).toBe(branch)
		expect(marker.closest(PaintGroup)).toBe(group)
		expect(marker.closest(Rect)).toBeNull()
		expect(leaf.closest(Rect)).toBe(leaf)
		expect(leaf.closest(PaintNode)).toBe(leaf)
		expect(leaf.contains(leaf)).toBe(true)
		expect(marker.contains(null)).toBe(false)
		expect(branch.contains(marker)).toBe(true)
		expect(marker.isDescendantOf(branch)).toBe(true)
		expect(branch.isDescendantOf(branch)).toBe(false)
		group.remove()
		expect(leaf.closest(Branch)).toBeNull()
		expect(group.contains(leaf)).toBe(true)
	})

	test('filters by depth using current parents and sparse order', () => {
		let root = new PaintGroup()
		let a = new PaintGroup()
		let b = new Rect(1, 1)
		let c = new PaintComment()
		let other = new PaintGroup()
		root.append(a, b)
		a.append(c)
		let selection = [b, other, c, a, b]
		expect(PaintNode.filterByDepth(selection, 0)).toEqual([other])
		expect(PaintNode.filterByDepth(selection, 1)).toEqual([a, b])
		expect(PaintNode.filterByDepth(selection, 2)).toEqual([c])
		expect(selection[0]).toBe(b)
		expect(PaintNode.sortTreeOrder(selection)).toBe(selection)
		expect(selection).toEqual([a, c, b, b, other])
		root.insertBefore(b, a)
		expect(PaintNode.filterByDepth(selection, 1)).toEqual([b, a])

		a.remove()
		expect(PaintNode.filterByDepth(selection, 0)).toEqual([a, other])
		expect(PaintNode.filterByDepth(selection, 1)).toEqual([c, b])
		expect(PaintNode.filterByDepth(selection, 2)).toEqual([])
	})
})


test('translation and inverse reuse keep relative results independent', async () => {
	let scene = new PaintScene()
	let a = new Rect(3, 5)
	let b = new Rect(1, 1)
	a.transform = Matrix.i().translate(10, 8)
	b.transform = Matrix.i().translate(2, 4)
	scene.root.append(a, b)
	await scene.untilRendered()
	let inverse = vi.spyOn(Matrix.prototype, 'tryInverse')
	try {
		expect(a.getBoxRelativeTo(b)).toEqual(new Box(8, 4, 3, 5))
		a.getTransformRelativeTo(b)!.reset()
		expect(a.worldTransform.e).toBe(10)
		expect(inverse).not.toHaveBeenCalled()
		b.transform = Matrix.i().scale(2)
		await scene.untilRendered()
		inverse.mockClear()
		a.getTransformRelativeTo(b)!.reset()
		expect(a.getTargetBoxRelativeTo(b)).toEqual(new Box(5, 4, 1.5, 2.5))
		expect(inverse).toHaveBeenCalledOnce()
		b.transform = Matrix.zero()
		await scene.untilRendered()
		expect(a.getBoxRelativeTo(b)).toBeNull()
		b.transform = Matrix.i().scale(4)
		await scene.untilRendered()
		expect(a.getBoxRelativeTo(b)).toEqual(new Box(2.5, 2, 0.75, 1.25))
	}
	finally {
		inverse.mockRestore()
		scene.dispose()
	}
})


test('identity placement shares immutable matrices across nested translations', async () => {
	let scene = new PaintScene()
	let group = new PaintGroup()
	let child = new Rect(1, 1)
	group.append(child)
	group.transform = Matrix.i().translate(7, 8)
	scene.mount(group)
	await scene.untilRendered()
	let initial = group.worldTransform
	expect(initial).toBe(group.transform)
	expect(child.worldTransform).toBe(initial)

	child.transform = Matrix.i().translate(4, 3)
	await scene.untilRendered()
	expect(child.worldTransform).toEqual(Matrix.i().translate(11, 11))
	let snapshot = child.worldTransform
	group.transform = Matrix.i().scale(2)
	await scene.untilRendered()
	expect(child.worldTransform).toEqual(group.worldTransform.multiply(child.transform))
	expect(initial.e).toBe(7)
	expect(snapshot.e).toBe(11)
	expect(child.transform.e).toBe(4)
	scene.dispose()
})


describe('Relative element geometry', () => {
	test('composes before bounding and keeps translation out of vectors', async () => {
		let scene = new PaintScene(new MemoryRenderer())
		let group = new PaintGroup()
		let a = new Rect(3, 5)
		let b = new Rect(1, 1)
		group.transform = new Matrix(1, 1, -1, 1, 20, 30)
		a.transform = new Matrix(0, 2, -2, 0, 12, 6)
		b.transform = new Matrix(2, 0, 0, 2, 2, 4)
		group.append(a, b)
		let expected = new Matrix(0, 1, -1, 0, 5, 1)
		expect(a.getTransformRelativeTo(b)).toEqual(expected)
		expect(a.getTransformRelativeTo(new Rect(1, 1))).toBeNull()

		scene.mount(group)
		await scene.untilRendered()
		let relative = a.getTransformRelativeTo(b)!
		expect(relative.transformPoint({x: 2, y: 1})).toEqual(new Point(4, 3))
		expect(relative.transformVector({x: 2, y: 1})).toEqual(new Vector(-1, 2))
		expect(a.getBoxRelativeTo(b)).toEqual(new Box(0, 1, 5, 3))
		expect(a.sceneToLocal(a.localToScene({x: 1, y: 2}))).toEqual(new Point(1, 2))

		let second = new PaintScene(new MemoryRenderer())
		let other = new Rect(3, 3)
		second.mount(other)
		expect(a.getBoxRelativeTo(other)).toBeNull()
		b.transform = Matrix.zero()
		await scene.untilRendered()
		expect(b.sceneToLocal({x: 0, y: 0})).toBeNull()
		expect(a.getTransformRelativeTo(b)).toBeNull()
		expect(b.getTransformRelativeTo(b)).toEqual(Matrix.i())
		scene.dispose()
		second.dispose()
	})
})
