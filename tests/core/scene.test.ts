import './setup'
import {Matrix} from 'ff-kit'
import {describe, expect, test, vi} from 'vitest'
import {MemoryRenderer, PaintGroup, PaintScene, Rect} from '../../out/index.js'


describe('PaintNode and PaintScene', () => {
	test('insertion, reordering and validation preserve stable identity', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let group = new PaintGroup()
		let a = new Rect(2, 3)
		let b = new Rect(4, 5)
		let c = new Rect(6, 7)
		group.appendChild(a)
		group.appendChild(c)
		group.insertBefore(b, c)
		scene.mount(group)
		await scene.untilRendered()

		expect(renderer.items).toEqual([a, b, c])
		group.insertBefore(c, a)
		group.appendChild(b)
		group.insertBefore(a, a)
		await scene.untilRendered()
		expect(renderer.items).toEqual([c, a, b])
		expect(renderer.frames[1].removed).toEqual([])

		expect(() => group.appendChild(group)).toThrow()
		expect(a).not.toHaveProperty('appendChild')
		expect(() => group.appendChild(scene.root)).toThrow()
		expect(() => group.insertBefore(a, scene.root)).toThrow()
		expect(() => group.replaceChildren([b, b])).toThrow()
		expect(() => scene.root.removeChild(b)).toThrow()
		expect(group.children).toEqual([c, a, b])
		scene.dispose()
	})

	test('layout offsets compose outside local transforms, and opacity multiplies', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let group = new PaintGroup()
		let rect = new Rect(10, 5, 'red')
		group.transform = Matrix.i().scaleSelf(2, 3).translateSelf(10, 20)
		group.opacity = 0.5
		rect.transform = Matrix.i().scaleSelf(3, 4)
		rect.opacity = 0.4

		group.appendChild(rect)
		rect.$setLayoutOffset(4, 6)
		scene.mount(group)
		await scene.untilRendered()
		expect(rect.worldBox).toEqual({x: 18, y: 38, width: 60, height: 60})
		expect(rect.worldOpacity).toBeCloseTo(0.2)
		expect(group.localBox).toEqual({x: 4, y: 6, width: 30, height: 20})
		expect(renderer.items[0].worldTransform.e).toBe(18)

		group.transform = Matrix.i()
		rect.opacity = 1
		await scene.untilRendered()
		expect(renderer.items[0].worldTransform.e).toBe(4)
		expect(renderer.items[0].worldOpacity).toBe(0.5)
		expect(renderer.frames[0].changed).toEqual([renderer.getGraphicId(rect)])
		expect(renderer.items[0]).toBe(rect)
		scene.dispose()
	})

	test('moving a subtree recomputes both sets of ancestor bounds', async () => {
		let scene = new PaintScene()
		let left = new PaintGroup()
		let right = new PaintGroup()
		let child = new Rect(6, 5)
		right.transform = Matrix.i().translateSelf(100, 10)
		scene.mount(left)
		scene.mount(right)
		left.appendChild(child)
		expect(scene.root.parent).toBeNull()
		expect(left.parent).toBe(scene.root)
		expect(child.parent).toBe(left)
		child.$setLayoutOffset(3, 4)
		await scene.untilRendered()
		expect(scene.root.localBox).toEqual({x: 3, y: 4, width: 6, height: 5})

		right.appendChild(child)
		expect(child.parent).toBe(right)
		await scene.untilRendered()
		expect(left.localBox).toBeNull()
		expect(right.localBox).toEqual({x: 0, y: 0, width: 6, height: 5})
		expect(child.worldBox).toEqual({x: 100, y: 10, width: 6, height: 5})
		expect(scene.root.localBox).toEqual(child.worldBox)

		right.remove()
		expect(right.parent).toBeNull()
		expect(child.parent).toBe(right)
		child.remove()
		expect(child.parent).toBeNull()
		scene.dispose()
	})

	test('measurement and arrangement follow the tree regardless of creation order', async () => {
		let trace: string[] = []

		/** Record each phase and use the child measurement to place it. */
		class Layout extends PaintGroup {
			/** Test label. */
			name = ''

			protected override measure() {
				trace.push('measure ' + this.name)
				return super.measure()
			}

			protected override arrange() {
				trace.push('arrange ' + this.name)
				let child = this.children[0]
				child?.$setLayoutOffset(child.measuredBox?.width ?? 0, 0)
			}
		}

		let scene = new PaintScene()
		let child = new Layout()
		let parent = new Layout()
		let rect = new Rect(10, 20)
		child.name = 'child'
		parent.name = 'parent'
		child.appendChild(rect)
		parent.appendChild(child)
		scene.mount(parent)
		await scene.untilRendered()

		expect(trace).toEqual(['measure child', 'measure parent', 'arrange parent', 'arrange child'])
		expect(rect.worldBox?.x).toBe(20)
		rect.fill = 'blue'
		await scene.untilRendered()
		expect(trace).toHaveLength(4)
		scene.dispose()
	})

	test('resizing a leaf leaves the measurement of unrelated branches intact', async () => {
		let measured = vi.fn()

		/** Count natural size requests. */
		class Fixed extends Rect {
			protected override measure() {
				measured()
				return super.measure()
			}
		}

		let scene = new PaintScene()
		let fixed = new Fixed(3, 3)
		let variable = new Rect(10, 10)
		scene.mount(fixed)
		scene.mount(variable)
		await scene.untilRendered()
		variable.width = 30
		await scene.untilRendered()
		expect(scene.root.measuredBox?.width).toBe(30)
		expect(measured).toHaveBeenCalledTimes(1)
		scene.dispose()
	})

	test('a change during layout settles before handing off a frame', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let rect = new Rect(1, 2)

		/** Change a measured input once, after the first measurement. */
		class Resize extends PaintGroup {
			protected override arrange() {
				rect.width = 50
			}
		}

		let group = new Resize()
		group.appendChild(rect)
		scene.mount(group)
		await scene.untilRendered()
		expect(renderer.frames).toHaveLength(1)
		expect(renderer.items[0]).toBe(rect)
		expect(rect.width).toBe(50)
		expect(group.measuredBox?.width).toBe(50)
		scene.dispose()
	})

	test('a renderer can hand over to a replacement during presentation', async () => {
		let next = new MemoryRenderer()
		let scene = new PaintScene({
			render() {
				scene.renderer = next
			},
			clear() {},
		})

		let rect = new Rect(3, 5)
		scene.mount(rect)
		await scene.untilRendered()
		expect(next.items[0]).toBe(rect)
		expect(next.frames[0].changed).toEqual([next.getGraphicId(rect)])
		scene.dispose()
	})

	test('dirty graphics are batched and a replacement renderer sees the full scene', async () => {
		let first = new MemoryRenderer()
		let second = new MemoryRenderer()
		let scene = new PaintScene(first)
		let a = new Rect(1, 1)
		let b = new Rect(2, 2)
		scene.mount(a)
		scene.mount(b)
		await scene.untilRendered()

		a.width = 4
		a.width = 5
		a.fill = 'green'
		await scene.untilRendered()
		expect(first.frames).toHaveLength(2)
		expect(first.frames[1].changed).toEqual([first.getGraphicId(a)])
		expect(first.items[0]).toBe(a)
		expect(a.width).toBe(5)

		scene.renderer = second
		await scene.untilRendered()
		expect(first.items).toEqual([])
		expect(second.items).toHaveLength(2)
		expect(second.frames[0].changed).toEqual([second.getGraphicId(a), second.getGraphicId(b)])
		scene.unmount(b)
		await scene.untilRendered()
		expect(second.frames[1].removed).toEqual([second.getGraphicId(b)])

		a.fill = 'red'
		let settled = scene.untilRendered()
		scene.dispose()
		scene.dispose()
		await settled
		expect(a.connected).toBe(false)
		expect(second.items).toEqual([])
		expect(() => scene.mount(a)).toThrow()
	})
})
