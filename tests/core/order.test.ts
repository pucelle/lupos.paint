import './setup'
import {describe, expect, test, vi} from 'vitest'
import {MemoryRenderer, PaintDirty, PaintGroup, PaintNode, PaintScene, Rect} from '../../out/index.js'


describe('Sparse sibling order', () => {
	test('rotating a large group moves just the first child and validates before detaching', () => {
		let parent = new PaintGroup()
		let nodes = Array.from({length: 10000}, () => new Rect())
		parent.replaceChildren(nodes)
		let insert = vi.spyOn(parent, 'insertBefore')
		let rotated = [...nodes.slice(1), nodes[0]]
		parent.replaceChildren(rotated)
		parent.replaceChildren(rotated)

		expect(insert).toHaveBeenCalledTimes(1)
		expect(insert).toHaveBeenCalledWith(nodes[0], null)
		expect(() => parent.replaceChildren([parent])).toThrow()
		expect(parent.children.every((node, i) => node === rotated[i])).toBe(true)
		expect(parent.children.length).toBe(nodes.length)
	})

	test('inserts, removals and moves preserve the positions of existing siblings', () => {
		let parent = new PaintGroup()
		let a = new Rect()
		let b = new Rect()
		let c = new Rect()
		let middle = new Rect()
		let first = new Rect()
		parent.replaceChildren([a, b, c])

		let positions = [a, b, c].map(node => node.$siblingOrder)
		expect(positions[1] - positions[0]).toBeGreaterThan(1)
		parent.insertBefore(middle, b)
		parent.insertBefore(first, a)
		expect(first.$siblingOrder).toBeLessThan(a.$siblingOrder)
		expect(middle.$siblingOrder).toBeGreaterThan(a.$siblingOrder)
		expect(middle.$siblingOrder).toBeLessThan(b.$siblingOrder)
		expect([a, b, c].map(node => node.$siblingOrder)).toEqual(positions)

		parent.appendChild(middle)
		expect(middle.$siblingOrder).toBeGreaterThan(c.$siblingOrder)
		first.remove()
		middle.remove()
		expect(parent.children).toEqual([a, b, c])
		expect(parent.children.map(node => node.$siblingOrder)).toEqual(positions)
	})

	test('crowded gaps regain space without relabeling descendants or other branches', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let group = new PaintGroup()
		let anchor = new PaintGroup()
		let leaf = new Rect()
		let other = new PaintGroup()
		let fixed = new Rect()
		anchor.replaceChildren([new Rect(), leaf])
		other.replaceChildren([new Rect(), fixed])
		let prefix = Array.from({length: 100}, () => new Rect())
		let suffix = Array.from({length: 100}, () => new Rect())
		group.replaceChildren([...prefix, anchor, ...suffix])
		scene.mount(group)
		scene.mount(other)
		await scene.untilRendered()

		let stable = [group, leaf, other, fixed, prefix[0], suffix[99]]
		let positions = stable.map(node => node.$siblingOrder)
		let inserted: Rect[] = []
		for (let i = 0; i < 80; i++) {
			let rect = new Rect()
			group.insertBefore(rect, anchor)
			inserted.push(rect)
		}

		await scene.untilRendered()
		expect(stable.map(node => node.$siblingOrder)).toEqual(positions)
		expect(renderer.frames[1].changed).toEqual(inserted.map(node => renderer.getGraphicId(node)))
		expect(group.children.slice(prefix.length, prefix.length + inserted.length)).toEqual(inserted)
		for (let i = 1; i < group.children.length; i++) {
			let order = group.children[i].$siblingOrder
			expect(order).toBeGreaterThan(group.children[i - 1].$siblingOrder)
		}

		inserted[25].remove()
		group.insertBefore(anchor, inserted[0])
		await scene.untilRendered()
		expect(group.children[prefix.length]).toBe(anchor)
		expect(group.children).not.toContain(inserted[25])
		expect(renderer.frames[2].removed).toEqual([renderer.getGraphicId(inserted[25])])
		scene.dispose()
	})

	test('separate trees have no relative order, even when their depths differ', () => {
		let left = new PaintGroup()
		let right = new PaintGroup()
		let leaf = new Rect()
		left.appendChild(leaf)

		expect(PaintNode.compareTreeOrder(left, right)).toBe(0)
		expect(PaintNode.compareTreeOrder(leaf, right)).toBe(0)
		expect(PaintNode.compareTreeOrder(right, leaf)).toBe(0)
	})

	test('mixed depths, shared prefixes and reparenting follow live preorder', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let a = new Rect()
		let b = new Rect()
		let c = new Rect()
		let left = new PaintGroup()
		let right = new PaintGroup()
		let branch = new PaintGroup()
		branch.appendChild(a)
		left.replaceChildren([branch, b])
		right.appendChild(c)
		scene.mount(left)
		scene.mount(right)
		await scene.untilRendered()

		let expected = [scene.root, left, branch, a, b, right, c]
		expect([...scene.walkNodes()]).toEqual(expected)
		expect(expected.toReversed().sort(PaintNode.compareTreeOrder)).toEqual(expected)
		expect(PaintNode.compareTreeOrder(branch, branch)).toBe(0)
		expect(PaintNode.compareTreeOrder(left, a)).toBeLessThan(0)
		expect(PaintNode.compareTreeOrder(a, left)).toBeGreaterThan(0)
		expect(PaintNode.compareTreeOrder(a, c)).toBeLessThan(0)

		c.fill = 'green'
		b.fill = 'red'
		a.fill = 'blue'
		await scene.untilRendered()
		expect(renderer.frames[1].changed).toEqual([a, b, c].map(node => renderer.getGraphicId(node)))

		let position = a.$siblingOrder
		right.appendChild(branch)
		a.fill = 'black'
		c.fill = 'black'
		b.fill = 'black'
		await scene.untilRendered()
		expect(a.$siblingOrder).toBe(position)
		expect(renderer.frames[2].changed).toEqual([b, c, a].map(node => renderer.getGraphicId(node)))
		expect(renderer.items).toEqual([b, c, a])

		let next = new PaintScene()
		next.mount(right)
		await Promise.all([scene.untilRendered(), next.untilRendered()])
		expect([...scene.walkNodes()]).toEqual([scene.root, left, b])
		expect([...next.walkNodes()]).toEqual([next.root, right, c, branch, a])
		expect(a.$siblingOrder).toBe(position)
		scene.dispose()
		next.dispose()
		expect([...next.walkNodes()]).toEqual([])
	})

	test('local edits skip full traversal and same-parent moves skip subtree layout', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let active = new PaintGroup()
		let quiet = new PaintGroup()
		let moved = new PaintGroup()
		let a = new Rect()
		let b = new Rect()
		moved.appendChild(a)
		active.replaceChildren([moved, b])
		let fixed = new Rect()
		quiet.appendChild(fixed)
		scene.mount(active)
		scene.mount(quiet)
		await scene.untilRendered()

		let walk = vi.spyOn(scene, 'walkElements')
		let children = vi.spyOn(quiet, 'children', 'get')
		let measure = vi.spyOn(moved, '$measure')
		let world = vi.spyOn(a, '$updateWorld')
		let original = moved.$siblingOrder
		active.insertBefore(moved, b)
		active.appendChild(b)
		active.replaceChildren([moved, b])
		await scene.untilRendered()
		expect(renderer.frames).toHaveLength(1)
		expect(moved.$siblingOrder).toBe(original)

		b.fill = 'red'
		await scene.untilRendered()
		active.appendChild(moved)
		expect(moved.dirty).toBe(PaintDirty.Structure)
		await scene.untilRendered()
		let inserted = new Rect()
		active.insertBefore(inserted, moved)
		await scene.untilRendered()
		inserted.remove()
		await scene.untilRendered()
		expect(measure).not.toHaveBeenCalled()
		expect(world).not.toHaveBeenCalled()
		expect(children).not.toHaveBeenCalled()
		expect(walk).not.toHaveBeenCalled()

		expect(renderer.items.slice(0, 2)).toEqual([b, a])
		expect(walk).toHaveBeenCalledTimes(1)
		let replacement = new MemoryRenderer()
		scene.renderer = replacement
		await scene.untilRendered()
		expect(walk).toHaveBeenCalledTimes(2)
		let expected = [b, a, fixed].map(node => replacement.getGraphicId(node))
		expect(replacement.frames[0].changed).toEqual(expected)
		scene.dispose()
	})
})
