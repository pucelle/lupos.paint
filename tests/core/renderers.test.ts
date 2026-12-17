import './setup'
import {describe, expect, test, vi} from 'vitest'
import {MemoryRenderer, PaintDirty, PaintElement, PaintScene, Rect} from '../../out/index.js'


/** Retain the actual input collections to check sharing across synchronous draws. */
class Probe extends MemoryRenderer {

	/** Dirty membership of the last draw. */
	changes: ReadonlyMap<PaintElement, PaintDirty> = new Map()

	/** Resource cleanup requested by the last draw. */
	removals: ReadonlySet<PaintElement> = new Set()

	/** Record the change sets visible to this target. */
	override render(scene: PaintScene) {
		this.changes = scene.dirtyNodes
		this.removals = scene.removedNodes
		super.render(scene)
	}
}


describe('Multiple renderers per scene', () => {
	test('targets share layout, first draw, incremental updates and removals in attachment order', async () => {
		let a = new Probe()
		let b = new Probe()
		let scene = new PaintScene([a, b, a])
		let rect = new Rect(10, 4)
		let other = new Rect(20, 3)
		let measure = vi.spyOn(rect, '$measure')
		let walk = vi.spyOn(scene, 'walkElements')
		let first = vi.spyOn(a, 'render')
		let second = vi.spyOn(b, 'render')
		scene.addRenderer(b)
		scene.mount(rect)
		scene.mount(other)
		await scene.untilRendered()

		expect(scene.renderers).toEqual([a, b])
		expect(scene.renderer).toBe(a)
		expect(first).toHaveBeenCalledBefore(second)
		expect(first).toHaveBeenCalledTimes(1)
		expect(second).toHaveBeenCalledTimes(1)
		expect(measure).toHaveBeenCalledTimes(1)
		expect(walk).toHaveBeenCalledTimes(1)
		expect(a.changes).toBe(b.changes)
		expect(a.changes.get(rect)).toBe(PaintDirty.All)

		rect.fill = 'blue'
		rect.fill = 'red'
		other.remove()
		await scene.untilRendered()
		expect(first).toHaveBeenCalledTimes(2)
		expect(second).toHaveBeenCalledTimes(2)
		expect(a.changes).toBe(b.changes)
		expect(a.changes.get(rect)).toBe(PaintDirty.Style)
		expect(a.removals).toBe(b.removals)
		expect(a.removals.has(other)).toBe(true)
		expect(a.frames[1]).toEqual({
			changed: [a.getGraphicId(rect)],
			removed: [a.getGraphicId(other)],
		})
		expect(b.frames).toEqual(a.frames)
		expect(measure).toHaveBeenCalledTimes(1)
		expect(walk).toHaveBeenCalledTimes(1)
		expect(a.items[0]).toBe(rect)
		expect(b.items[0]).toBe(rect)
		scene.dispose()
	})

	test('each renderer tracks graphic identity independently across changes and removals', async () => {
		let first = new MemoryRenderer()
		let second = new MemoryRenderer()
		let scene = new PaintScene([first, second])
		let a = new Rect()
		let b = new Rect()
		let firstA = first.getGraphicId(a)
		let secondB = second.getGraphicId(b)
		scene.mount(a)
		scene.mount(b)
		await scene.untilRendered()

		let firstB = first.getGraphicId(b)
		let secondA = second.getGraphicId(a)
		expect(firstA).not.toBe(firstB)
		expect(secondA).not.toBe(secondB)
		expect(first.frames[0].changed).toEqual([firstA, firstB])
		expect(second.frames[0].changed).toEqual([secondA, secondB])

		a.fill = 'red'
		b.remove()
		await scene.untilRendered()
		expect(first.frames[1]).toEqual({changed: [firstA], removed: [firstB]})
		expect(second.frames[1]).toEqual({changed: [secondA], removed: [secondB]})
		scene.dispose()
	})

	test('late targets share a full draw while existing targets keep only their changes', async () => {
		let a = new Probe()
		let b = new Probe()
		let c = new Probe()
		let scene = new PaintScene(a)
		let rect = new Rect()
		let other = new Rect()
		let removed = new Rect()
		scene.mount(rect)
		scene.mount(other)
		scene.mount(removed)
		await scene.untilRendered()

		let walk = vi.spyOn(scene, 'walkElements')
		let measure = vi.spyOn(rect, '$measure')
		rect.opacity = 0.5
		removed.remove()
		scene.addRenderer(b)
		scene.addRenderer(c)
		await scene.untilRendered()

		expect(walk).toHaveBeenCalledTimes(1)
		expect(measure).not.toHaveBeenCalled()
		expect(a.changes.get(rect)).toBe(PaintDirty.Opacity)
		expect(a.changes.has(other)).toBe(false)
		expect(a.removals.has(removed)).toBe(true)
		expect(b.changes).toBe(c.changes)
		expect(b.changes.get(rect)).toBe(PaintDirty.All)
		expect(b.changes.get(other)).toBe(PaintDirty.All)
		expect(b.removals.size).toBe(0)
		expect(c.removals.size).toBe(0)

		scene.removeRenderer(b)
		scene.addRenderer(b)
		scene.addRenderer(a)
		await scene.untilRendered()
		expect(scene.renderers).toEqual([a, c, b])
		expect(a.frames).toHaveLength(2)
		expect(c.frames).toHaveLength(1)
		expect(b.frames[0].changed).toEqual([b.getGraphicId(rect), b.getGraphicId(other)])
		expect(walk).toHaveBeenCalledTimes(2)
		scene.dispose()
	})

	test('removing or selecting targets clears each detached connection exactly once', async () => {
		let a = new MemoryRenderer()
		let b = new MemoryRenderer()
		let c = new MemoryRenderer()
		let scene = new PaintScene(a, b, c)
		let clearA = vi.spyOn(a, 'clear')
		let clearB = vi.spyOn(b, 'clear')
		let clearC = vi.spyOn(c, 'clear')
		let rect = new Rect()
		scene.mount(rect)
		await scene.untilRendered()

		rect.fill = 'red'
		scene.removeRenderer(a)
		scene.removeRenderer(a)
		expect(scene.renderer).toBe(b)
		await scene.untilRendered()
		expect(a.items).toEqual([])
		expect(clearA).toHaveBeenCalledTimes(1)
		expect(b.frames).toHaveLength(2)
		expect(c.frames).toHaveLength(2)

		scene.renderer = c
		await scene.untilRendered()
		expect(scene.renderers).toEqual([c])
		expect(clearB).toHaveBeenCalledTimes(1)
		expect(clearC).not.toHaveBeenCalled()
		expect(c.frames).toHaveLength(2)

		scene.renderer = null
		rect.width = 9
		await scene.untilRendered()
		expect(scene.renderer).toBeNull()
		expect(scene.renderers).toHaveLength(0)
		expect(rect.worldBox?.width).toBe(9)
		expect(clearC).toHaveBeenCalledTimes(1)

		scene.addRenderer(a)
		scene.addRenderer(b)
		let settled = scene.untilRendered()
		scene.dispose()
		scene.dispose()
		await settled
		expect(clearA).toHaveBeenCalledTimes(2)
		expect(clearB).toHaveBeenCalledTimes(2)
		expect(clearC).toHaveBeenCalledTimes(1)
		expect(scene.renderers).toHaveLength(0)
		expect(() => scene.addRenderer(a)).toThrow('disposed')
	})

	test('changes to membership during a draw take effect without delivering stale passes', async () => {
		let b = new Probe()
		let c = new Probe()
		let d = new Probe()
		let rect = new Rect()
		let skip = vi.spyOn(b, 'render')
		let clear = vi.spyOn(b, 'clear')
		let seen: PaintDirty[] = []
		let scene = new PaintScene({
			render(current) {
				seen.push(rect.dirty)
				if (seen.length === 1) {
					current.removeRenderer(b)
					current.addRenderer(b)
					current.addRenderer(d)
					rect.fill = 'green'
				}
			},
			clear() {},
		}, b, c)

		scene.mount(rect)
		await scene.untilRendered()
		expect(seen).toEqual([PaintDirty.All, PaintDirty.Style])
		expect(skip).toHaveBeenCalledTimes(1)
		expect(clear).toHaveBeenCalledTimes(1)
		expect(b.changes.get(rect)).toBe(PaintDirty.All)
		expect(b.changes).toBe(d.changes)
		expect(c.frames).toHaveLength(2)
		expect(c.changes.get(rect)).toBe(PaintDirty.Style)
		scene.dispose()
	})

	test('failed targets retain missed work without replaying it to healthy targets', async () => {
		let failed = new Probe()
		let healthy = new Probe()
		let scene = new PaintScene([failed, healthy])
		let a = new Rect()
		let b = new Rect()
		let c = new Rect()
		scene.mount(a)
		scene.mount(b)
		scene.mount(c)
		await scene.untilRendered()

		vi.spyOn(failed, 'render').mockImplementationOnce(() => {
			throw new Error('Target failed')
		})

		a.fill = 'blue'
		c.remove()
		await expect(scene.untilRendered()).rejects.toThrow('Target failed')
		expect(healthy.changes.get(a)).toBe(PaintDirty.Style)
		expect(healthy.removals.has(c)).toBe(true)
		expect(a.dirty).toBe(PaintDirty.Style)

		b.opacity = 0.5
		await scene.untilRendered()
		expect(healthy.frames[2]).toEqual({changed: [healthy.getGraphicId(b)], removed: []})
		expect(failed.frames[1]).toEqual({
			changed: [failed.getGraphicId(a), failed.getGraphicId(b)],
			removed: [failed.getGraphicId(c)],
		})
		expect(failed.changes.get(a)).toBe(PaintDirty.Style)
		expect(failed.changes.get(b)).toBe(PaintDirty.Opacity)
		expect(scene.dirtyNodes.size).toBe(0)
		expect(scene.removedNodes.size).toBe(0)
		scene.dispose()
	})

	test('a renderer error leaves later draws and writes from the same pass scheduled', async () => {
		let main = new Probe()
		let added = new Probe()
		let rect = new Rect(1, 2)
		let fail = true
		let scene = new PaintScene({
			render(current) {
				if (fail) {
					fail = false
					current.addRenderer(added)
					rect.width = 12
					throw new Error('First pass failed')
				}
			},
			clear() {},
		}, main)

		scene.mount(rect)
		await expect(scene.untilRendered()).rejects.toThrow('First pass failed')
		expect(rect.worldBox?.width).toBe(12)
		expect(main.frames).toHaveLength(2)
		expect(main.changes.get(rect)).toBe(PaintDirty.Geometry | PaintDirty.Layout)
		expect(added.frames).toHaveLength(1)
		expect(added.changes.get(rect)).toBe(PaintDirty.All)
		expect(scene.dirtyNodes.size).toBe(0)
		scene.dispose()
	})

	test('errors from multiple renderers are reported together without blocking cleanup', async () => {
		let first = new Probe()
		let second = new Probe()
		let healthy = new Probe()
		let scene = new PaintScene([first, second, healthy])
		let errorA = new Error('First failed')
		let errorB = new Error('Second failed')
		vi.spyOn(first, 'render').mockImplementationOnce(() => {
			throw errorA
		})

		vi.spyOn(second, 'render').mockImplementationOnce(() => {
			throw errorB
		})

		scene.mount(new Rect())
		await expect(scene.untilRendered()).rejects.toMatchObject({errors: [errorA, errorB]})
		expect(healthy.frames).toHaveLength(1)
		scene.removeRenderer(first)
		scene.removeRenderer(second)
		expect(scene.dirtyNodes.size).toBe(0)

		let clear = vi.spyOn(healthy, 'clear').mockImplementationOnce(() => {
			throw new Error('Cleanup failed')
		})
		let other = vi.spyOn(first, 'clear')
		scene.addRenderer(first)
		await scene.untilRendered()
		expect(() => scene.dispose()).toThrow('Cleanup failed')
		expect(clear).toHaveBeenCalledTimes(1)
		expect(other).toHaveBeenCalledTimes(1)
		expect(scene.renderers).toHaveLength(0)
	})
})
