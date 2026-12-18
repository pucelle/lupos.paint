import './setup'
import {Matrix} from 'ff-kit'
import {describe, expect, test, vi} from 'vitest'
import {MemoryRenderer, PaintDirty, PaintElement, PaintGraphic, PaintGroup, PaintScene, Rect} from '../../out/index.js'


/** Save just the latest flags for assertions made after the scene settles. */
class Probe extends MemoryRenderer {

	/** Live node keys, with the flags received during render. */
	changes = new Map<PaintElement, PaintDirty>()

	/** Nodes released by this scene, including group boundaries. */
	removals = new Set<PaintElement>()

	/** Capture membership before the next pass clears the dirty state. */
	override render(scene: PaintScene) {
		this.changes = new Map(scene.dirtyNodes)
		this.removals = new Set(scene.removedNodes)
		super.render(scene)
	}
}


describe('Direct component rendering', () => {
	test('the renderer reads live graphics in tree order and sees a full replay on attachment', async () => {

		/** A custom primitive with data that only its own renderer understands. */
		class Label extends PaintGraphic {

			/** Text to draw. */
			text = 'hello'

			/** This probe has no geometric extent. */
			protected override measure() {
				return null
			}
		}

		let scene = new PaintScene()
		let group = new PaintGroup()
		let label = new Label()
		let rect = new Rect(10, 2)
		group.appendChild(rect)
		group.appendChild(label)
		scene.mount(group)
		await scene.untilRendered()
		expect(scene.dirtyNodes.size).toBe(0)

		let renderer = new Probe()
		scene.renderer = renderer
		await scene.untilRendered()
		let nodes = [...scene.walkNodes()]
		expect(nodes).toEqual([scene.root, group, rect, label])
		expect([...renderer.changes.keys()]).toEqual(nodes)
		expect([...renderer.changes.values()]).toEqual(Array(4).fill(PaintDirty.All))
		expect(renderer.items[0]).toBe(rect)
		expect(renderer.items[1]).toBe(label)
		expect(label).not.toHaveProperty('appendChild')

		let item = renderer.items[1] as Label
		label.text = 'world'
		label.invalidatePaint()
		await scene.untilRendered()
		expect(item.text).toBe('world')
		expect(renderer.changes.size).toBe(1)
		expect(renderer.changes.get(label)).toBe(PaintDirty.Style)
		scene.dispose()
	})

	test('visibility propagates through groups without changing layout or local opacity', async () => {
		let renderer = new Probe()
		let scene = new PaintScene(renderer)
		let group = new PaintGroup()
		let rect = new Rect(8, 3)
		group.append(rect)
		scene.mount(group)
		await scene.untilRendered()

		let measure = vi.spyOn(rect, '$measure')
		group.visible = false
		await scene.untilRendered()
		expect(renderer.changes.get(rect)).toBe(PaintDirty.Visibility)
		expect(rect.visible).toBe(true)
		expect(rect.worldVisible).toBe(false)
		expect(rect.worldOpacity).toBe(1)
		expect(renderer.items).toEqual([])
		expect(scene.root.localBox?.width).toBe(8)
		expect(measure).not.toHaveBeenCalled()

		scene.mount(rect)
		await scene.untilRendered()
		expect(rect.worldVisible).toBe(true)
		expect(renderer.items).toEqual([rect])
		rect.disabled = true
		rect.cursor = 'pointer'
		expect(rect.dirty).toBe(PaintDirty.Interaction)
		scene.dispose()
	})

	test('repeated style changes skip layout, world properties and clean siblings', async () => {
		let renderer = new Probe()
		let scene = new PaintScene(renderer)
		let a = new Rect(5, 1)
		let b = new Rect(6, 2)
		scene.mount(a)
		scene.mount(b)
		await scene.untilRendered()
		expect(renderer.changes.get(scene.root)).toBe(PaintDirty.All)
		expect(renderer.changes.get(a)).toBe(PaintDirty.All)

		let measure = vi.spyOn(a, '$measure')
		let arrange = vi.spyOn(scene.root, '$arrange')
		let bounds = vi.spyOn(scene.root, '$updateBounds')
		let world = vi.spyOn(a, '$updateWorld')
		let sibling = vi.spyOn(b, '$updateWorld')
		a.fill = 'red'
		a.fill = 'green'
		expect(a.dirty).toBe(PaintDirty.Style)
		expect(b.dirty).toBe(PaintDirty.None)
		await scene.untilRendered()

		expect(renderer.changes.size).toBe(1)
		expect(renderer.changes.get(a)).toBe(PaintDirty.Style)
		expect((renderer.items[0] as Rect).fill).toBe('green')
		expect(measure).not.toHaveBeenCalled()
		expect(arrange).not.toHaveBeenCalled()
		expect(bounds).not.toHaveBeenCalled()
		expect(world).not.toHaveBeenCalled()
		expect(sibling).not.toHaveBeenCalled()
		expect(a.dirty).toBe(PaintDirty.None)
		expect(scene.dirtyNodes.size).toBe(0)

		a.fill = 'green'
		a.width = 5
		a.opacity = 1
		a.transform = Matrix.i()
		a.$setLayoutOffset(0, 0)
		a.invalidate(PaintDirty.None)
		await scene.untilRendered()
		expect(renderer.frames).toHaveLength(2)
		scene.dispose()
	})

	test('size and style merge while layout propagates only up the affected branch', async () => {
		let renderer = new Probe()
		let scene = new PaintScene(renderer)
		let parent = new PaintGroup()
		let rect = new Rect(2, 3)
		let sibling = new Rect(1, 1)
		parent.appendChild(rect)
		scene.mount(parent)
		scene.mount(sibling)
		await scene.untilRendered()

		let measure = vi.spyOn(sibling, '$measure')
		let world = vi.spyOn(rect, '$updateWorld')
		rect.width = 8
		rect.height = 9
		rect.fill = 'blue'
		let flags = PaintDirty.Geometry | PaintDirty.Layout | PaintDirty.Style
		expect(rect.dirty).toBe(flags)
		await scene.untilRendered()

		expect(renderer.changes.get(rect)).toBe(flags)
		expect(renderer.changes.get(parent)).toBe(PaintDirty.Layout)
		expect(renderer.changes.get(scene.root)).toBe(PaintDirty.Layout)
		expect(renderer.changes.has(sibling)).toBe(false)
		expect(scene.root.localBox).toEqual({x: 0, y: 0, width: 8, height: 9})
		expect(measure).not.toHaveBeenCalled()
		expect(world).not.toHaveBeenCalled()
		expect(renderer.frames[1].changed).toEqual([renderer.getGraphicId(rect)])
		scene.dispose()
	})

	test('overlapping transform and opacity changes visit each affected descendant once', async () => {
		let renderer = new Probe()
		let scene = new PaintScene(renderer)
		let outer = new PaintGroup()
		let inner = new PaintGroup()
		let rect = new Rect(2, 3)
		let other = new Rect(2, 3)
		outer.appendChild(inner)
		inner.appendChild(rect)
		scene.mount(outer)
		scene.mount(other)
		await scene.untilRendered()

		let world = vi.spyOn(rect, '$updateWorld')
		let sibling = vi.spyOn(other, '$updateWorld')
		inner.opacity = 0.5
		outer.transform = Matrix.i().translateSelf(10, 20)
		rect.opacity = 0.8
		await scene.untilRendered()

		let inherited = PaintDirty.Transform | PaintDirty.Opacity
		expect(renderer.changes.get(outer)).toBe(PaintDirty.Transform | PaintDirty.Layout)
		expect(renderer.changes.get(inner)).toBe(inherited)
		expect(renderer.changes.get(rect)).toBe(inherited)
		expect(rect.worldOpacity).toBeCloseTo(0.4)
		expect(rect.worldBox).toEqual({x: 10, y: 20, width: 2, height: 3})
		expect(world).toHaveBeenCalledExactlyOnceWith(inherited)
		expect(sibling).not.toHaveBeenCalled()

		let matrix = rect.worldTransform
		let measure = vi.spyOn(outer, '$measure')
		let bounds = vi.spyOn(outer, '$updateBounds')
		outer.opacity = 0.5
		await scene.untilRendered()
		expect(renderer.changes.get(rect)).toBe(PaintDirty.Opacity)
		expect(rect.worldOpacity).toBeCloseTo(0.2)
		expect(rect.worldTransform).toBe(matrix)
		expect(bounds).not.toHaveBeenCalled()

		inner.$setLayoutOffset(4, 8)
		await scene.untilRendered()
		expect(renderer.changes.get(rect)).toBe(PaintDirty.Transform)
		expect(rect.worldBox).toEqual({x: 14, y: 28, width: 2, height: 3})
		expect(outer.worldBox).toEqual(rect.worldBox)
		expect(scene.root.localBox).toEqual({x: 0, y: 0, width: 16, height: 31})
		expect(renderer.changes.get(outer)).toBe(PaintDirty.Layout)
		expect(measure).not.toHaveBeenCalled()
		expect(bounds).toHaveBeenCalledTimes(1)
		scene.dispose()
	})

	test('moves dirty both parents, remounts cancel releases and cross-scene moves release the subtree', async () => {
		let renderer = new Probe()
		let scene = new PaintScene(renderer)
		let left = new PaintGroup()
		let right = new PaintGroup()
		let group = new PaintGroup()
		let rect = new Rect(2, 3)
		right.opacity = 0.5
		right.transform = Matrix.i().translateSelf(5, 6)
		group.appendChild(rect)
		left.appendChild(group)
		scene.mount(left)
		scene.mount(right)
		await scene.untilRendered()

		right.appendChild(group)
		await scene.untilRendered()
		let structure = PaintDirty.Structure | PaintDirty.Layout
		expect(renderer.changes.get(left)).toBe(structure)
		expect(renderer.changes.get(right)).toBe(structure)
		expect(renderer.changes.get(rect)).toBe(PaintDirty.Transform | PaintDirty.Opacity | PaintDirty.Visibility)
		expect(renderer.removals.size).toBe(0)
		expect(rect.worldOpacity).toBe(0.5)
		expect(rect.worldBox?.x).toBe(5)

		group.remove()
		expect(scene.removedNodes.has(rect)).toBe(true)
		left.appendChild(group)
		await scene.untilRendered()
		expect(renderer.removals.size).toBe(0)
		expect(renderer.changes.get(rect)).toBe(PaintDirty.All)

		let next = new Probe()
		let other = new PaintScene(next)
		rect.fill = 'blue'
		other.mount(group)
		await Promise.all([scene.untilRendered(), other.untilRendered()])
		expect([...renderer.removals]).toEqual([group, rect])
		expect(renderer.changes.has(rect)).toBe(false)
		expect(renderer.frames.at(-1)?.removed).toEqual([renderer.getGraphicId(rect)])
		expect(scene.removedNodes.size).toBe(0)
		expect(next.changes.get(rect)).toBe(PaintDirty.All)
		expect(next.items[0]).toBe(rect)
		expect(rect.dirty).toBe(PaintDirty.None)
		scene.dispose()
		other.dispose()
	})

	test('writes during rendering create another pass even for the same dirty bit', async () => {
		let rect = new Rect(1, 2)
		let other = new Rect(3, 4)
		let fills: Rect['fill'][] = []
		let flags: PaintDirty[] = []
		let scene = new PaintScene({
			render(current) {
				fills.push(rect.fill)
				flags.push(rect.dirty)

				if (rect.fill === 'red') {
					let changes = current.dirtyNodes
					rect.fill = 'green'
					other.remove()
					expect(current.dirtyNodes).toBe(changes)
					expect(changes.size).toBe(1)
					expect(current.removedNodes.size).toBe(0)
				}
				else if (rect.fill === 'green') {
					expect(current.removedNodes.has(other)).toBe(true)
				}
			},
			clear() {},
		})

		scene.mount(rect)
		scene.mount(other)
		await scene.untilRendered()
		rect.fill = 'red'
		await scene.untilRendered()
		expect(fills).toEqual(['black', 'red', 'green'])
		expect(flags).toEqual([PaintDirty.All, PaintDirty.Style, PaintDirty.Style])
		expect(rect.dirty).toBe(PaintDirty.None)
		expect(scene.removedNodes.size).toBe(0)
		scene.dispose()
	})

	test('a failed renderer retains changes and removals for the next successful pass', async () => {
		let rect = new Rect(1, 2)
		let other = new Rect(3, 4)
		let fail = false
		let renderer = new Probe()
		let scene = new PaintScene({
			render(current) {
				if (fail) {
					throw new Error('Renderer failed')
				}

				renderer.render(current)
			},
			clear() {
				renderer.clear()
			},
		})

		scene.mount(rect)
		scene.mount(other)
		await scene.untilRendered()
		fail = true
		rect.fill = 'red'
		other.remove()
		await expect(scene.untilRendered()).rejects.toThrow('Renderer failed')
		expect(rect.dirty).toBe(PaintDirty.Style)
		expect(scene.removedNodes.has(other)).toBe(true)

		fail = false
		rect.opacity = 0.5
		await scene.untilRendered()
		expect(renderer.changes.get(rect)).toBe(PaintDirty.Style | PaintDirty.Opacity)
		expect(renderer.removals.has(other)).toBe(true)
		expect(scene.dirtyNodes.size).toBe(0)
		expect(scene.removedNodes.size).toBe(0)
		scene.dispose()
	})
})
