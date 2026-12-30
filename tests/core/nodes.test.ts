import './setup'
import {EventFirer} from 'lupos'
import {describe, expect, test, vi} from 'vitest'
import {MemoryRenderer, PaintComment, PaintComponent, PaintElement, PaintGroup, PaintNode, PaintNodeType, PaintScene, Rect} from '../../out/index.js'


describe('Structural paint nodes', () => {
	test('nodeType identifies the exact kind and guards include derived kinds', () => {
		let comment = new PaintComment('slot')
		let rect = new Rect()
		let group = new PaintGroup()
		let component = new PaintComponent()
		let nodes: PaintNode[] = [comment, rect, group, component]

		expect(PaintNodeType.Element).toBe(1)
		expect(PaintNodeType.Comment).toBe(8)
		expect(comment.nodeType).toBe(PaintNodeType.Comment)
		expect(rect.nodeType).toBe(PaintNodeType.Element)
		expect(group.nodeType).toBe(PaintNodeType.Group)
		expect(component.nodeType).toBe(PaintNodeType.Component)

		for (let node of nodes) {
			expect(Object.hasOwn(node, 'nodeType')).toBe(false)
		}

		let elements: PaintElement[] = nodes.filter(node => node.isElement())
		let groups: PaintGroup[] = nodes.filter(node => node.isGroup())
		let components: PaintComponent[] = nodes.filter(node => node.isComponent())
		let anchors: PaintComment[] = nodes.filter(node => node.isComment())

		expect(elements).toEqual([rect, group, component])
		expect(groups).toEqual([group, component])
		expect(components).toEqual([component])
		expect(anchors).toEqual([comment])
	})

	test('component subclasses participate in group traversal, layout and cycle checks', async () => {
		/** Place the first child relative to this component. */
		class Panel extends PaintComponent {

			/** Apply a layout offset inherited by nested graphics. */
			protected override arrange() {
				this.children[0].$setLayoutOffset(4, 2)
			}
		}

		let scene = new PaintScene()
		let panel = new Panel()
		let anchor = new PaintComment()
		let group = new PaintGroup()
		let rect = new Rect(7, 3)
		group.append(rect)
		panel.append(anchor, group)
		expect(panel.nodeType).toBe(PaintNodeType.Component)
		expect(() => group.append(panel)).toThrow('ancestor')

		scene.mount(panel)
		await scene.untilRendered()
		expect([...scene.walkNodes()]).toEqual([scene.root, panel, anchor, group, rect])
		expect([...scene.walkElements()]).toEqual([scene.root, panel, group, rect])
		expect(group.layoutOffset).toEqual({x: 4, y: 2})
		expect(rect.worldBox).toEqual({x: 4, y: 2, width: 7, height: 3})

		panel.opacity = 0.5
		await scene.untilRendered()
		expect(rect.worldOpacity).toBe(0.5)
		scene.dispose()
	})

	test('comments have only tree state, elements own the Lupos event API', () => {
		let comment = new PaintComment()
		expect(comment.data).toBe('')
		expect(comment).not.toBeInstanceOf(EventFirer)
		expect(comment.childNodes).toEqual([])

		for (let key of ['on', 'fire', 'removeAllListeners', 'eventListenerMap', 'dirty', 'transform', 'iid', 'appendChild']) {
			expect(comment).not.toHaveProperty(key)
		}

		for (let element of [new PaintGroup(), new Rect(), new PaintComponent()]) {
			expect(element).toBeInstanceOf(EventFirer)
		}
	})

	test('sibling operations keep structural order and a filtered element view', () => {
		let group = new PaintGroup()
		let a = new Rect(1)
		let b = new Rect(2)
		let first = new PaintComment('start')
		let last = new PaintComment('end')
		group.append(a, b)
		let elements = group.children
		group.prepend(first)
		a.after(last)
		expect(group.firstChild).toBe(first)
		expect(group.lastChild).toBe(b)
		expect(group.contains(first)).toBe(true)
		expect(group.childNodes).toEqual([first, a, last, b])
		expect(group.children).toBe(elements)
		expect(elements).toEqual([a, b])
		expect(first.previousSibling).toBeNull()
		expect(a.previousSibling).toBe(first)
		expect(a.nextSibling).toBe(last)
		expect(b.nextSibling).toBeNull()

		first.replaceWith(first, last, a)
		expect(group.childNodes).toEqual([first, last, a, b])
		expect(group.children).toBe(elements)
		last.before(b)
		expect(group.childNodes).toEqual([first, b, last, a])
		expect(group.children).toEqual([b, a])
		expect(group.children).toBe(group.children)
		expect([...group.childNodes].reverse().sort(PaintNode.compareTreeOrder)).toEqual(group.childNodes)

		last.replaceWith()
		first.remove()
		first.after(a)
		expect(first.parent).toBeNull()
		expect(first.nextSibling).toBeNull()
		expect(group.contains(last)).toBe(false)
		expect(group.children).toEqual([b, a])
		expect(group.childNodes).toEqual([b, a])
	})

	test('invalid insertions leave the old tree intact', () => {
		let root = new PaintGroup()
		let group = new PaintGroup()
		let anchor = new PaintComment()
		let rect = new Rect()
		root.append(group)
		group.append(anchor)
		expect(root.contains(anchor)).toBe(true)
		expect(() => anchor.before(rect, root)).toThrow('ancestor')
		expect(() => group.replaceChildren([anchor, anchor])).toThrow('only occur once')
		expect(() => root.insertBefore(rect, anchor)).toThrow('direct child')
		expect(group.childNodes).toEqual([anchor])
		expect(rect.parent).toBeNull()
	})

	test('inserting and moving markers skips layout, dirty work and both renderers', async () => {
		let main = new MemoryRenderer()
		let preview = new MemoryRenderer()
		let scene = new PaintScene([main, preview])
		let group = new PaintGroup()
		let a = new Rect(4, 7)
		let b = new Rect(3, 2)
		group.append(a, b)
		scene.mount(group)
		await scene.untilRendered()

		let measure = vi.spyOn(group, '$measure')
		let arrange = vi.spyOn(group, '$arrange')
		let world = vi.spyOn(a, '$updateWorld')
		let start = new PaintComment('start')
		let end = new PaintComment('end')
		b.before(start, end)
		expect(start.scene).toBe(scene)
		expect([...scene.walkNodes()]).toEqual([scene.root, group, a, start, end, b])
		expect([...scene.walkElements()]).toEqual([scene.root, group, a, b])
		group.replaceChildren([a, b, start, end])
		start.data = 'changed'
		scene.mount(end)
		expect(end.parent).toBe(scene.root)
		start.remove()
		end.remove()
		expect(start.attached).toBe(false)
		expect(scene.dirtyNodes.size).toBe(0)
		expect(scene.removedNodes.size).toBe(0)
		await scene.untilRendered()

		expect(measure).not.toHaveBeenCalled()
		expect(arrange).not.toHaveBeenCalled()
		expect(world).not.toHaveBeenCalled()
		expect(main.frames).toHaveLength(1)
		expect(preview.frames).toHaveLength(1)
		scene.dispose()
	})

	test('layout, first draw and subtree removal exclude structural children', async () => {
		/** Lay out each visible item with one unit of spacing. */
		class Row extends PaintGroup {

			/** Position children from their measured widths. */
			protected override arrange() {
				let x = 0
				for (let child of this.children) {
					child.$setLayoutOffset(x, 0)
					x += child.measuredBox!.width + 1
				}
			}
		}

		let scene = new PaintScene()
		let row = new Row()
		let a = new Rect(4, 7)
		let b = new Rect(3, 2)
		let anchor = new PaintComment()
		row.append(new PaintComment(), a, anchor, b, new PaintComment())
		scene.mount(row)
		await scene.untilRendered()
		expect(row.localBox?.width).toBe(8)
		expect(b.worldBox?.x).toBe(5)

		let renderer = new MemoryRenderer()
		let dirty: PaintElement[] = []
		let removed: PaintElement[] = []
		scene.addRenderer({
			render(scene) {
				dirty = [...scene.dirtyNodes.keys()]
				removed = [...scene.removedNodes]
			},
			clear() {},
		})
		scene.addRenderer(renderer)
		await scene.untilRendered()
		expect(dirty).toEqual([scene.root, row, a, b])
		expect(renderer.items).toEqual([a, b])

		row.remove()
		await scene.untilRendered()
		expect(removed).toEqual([row, a, b])
		expect(anchor.attached).toBe(false)
		expect(anchor.parent).toBe(row)
		expect(renderer.items).toEqual([])
		scene.dispose()
	})
})


test('tree order agrees with preorder after moving nested branches', () => {
	let root = new PaintGroup()
	let a = new PaintGroup()
	let b = new PaintGroup()
	let c = new PaintGroup()
	let d = new PaintGroup()
	let slot = new PaintComment()
	let rect = new Rect()
	let other = new PaintGroup()
	root.append(a, slot, b)
	a.append(c)
	c.append(d)
	d.append(rect)

	/** Lists the subtree in preorder without using the comparator. */
	function preorder(node: PaintNode): PaintNode[] {
		return [node, ...node.childNodes.flatMap(preorder)]
	}

	for (let parent of [c, b, other, root]) {
		parent.prepend(d)

		for (let tree of [root, other]) {
			let nodes = preorder(tree)
			for (let [i, left] of nodes.entries()) {
				for (let [j, right] of nodes.entries()) {
					expect(Math.sign(PaintNode.compareTreeOrder(left, right))).toBe(Math.sign(i - j))
				}
			}
		}

		expect(PaintNode.compareTreeOrder(root, other)).toBe(0)
	}
})
