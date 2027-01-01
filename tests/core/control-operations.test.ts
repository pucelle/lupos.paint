import './setup'
import {describe, expect, test, vi} from 'vitest'
import {Box, Direction, Matrix, Point} from 'ff-kit'
import {PaintScene, PaintView, ResizeHandles, ResizeMode, SelectionController, ViewInteractions, resizeBox} from 'lupos.paint'
import {innerBox, reveal} from '../../out/controls/viewer/viewer-constraints'
import {ViewerAnimation} from '../../out/controls/viewer/viewer-animation'
import {InertialMovement} from '../../out/controls/viewer/inertial-movement'
import {createTarget} from './svg-host'


describe('camera geometry and motion', () => {
	test('discrete steps snap to integers and reciprocals without stalling', () => {
		let view = new PaintView(createTarget(), {viewer: {transition: false}})
		let viewer = view.viewer

		viewer.reset(Matrix.i().scale(1.6))
		viewer.zoomIn()
		expect(viewer.currentZoom).toBe(2)
		viewer.reset(Matrix.i().scale(0.63))
		viewer.zoomOut()
		expect(viewer.currentZoom).toBe(0.5)

		for (let value of [0.25, 0.5, 1, 2, 4]) {
			viewer.reset(Matrix.i().scale(value))
			viewer.zoomIn()
			expect(viewer.currentZoom).toBeGreaterThan(value)
			viewer.reset(Matrix.i().scale(value))
			viewer.zoomOut()
			expect(viewer.currentZoom).toBeLessThan(value)
		}

		viewer.reset(Matrix.i().scale(0.9))
		viewer.zoomIn()
		expect(viewer.currentZoom).toBe(1)
		viewer.options.zoomRounded = false
		viewer.reset(Matrix.i().scale(0.9))
		viewer.zoomIn()
		expect(viewer.currentZoom).toBe(1.125)

		viewer.options.maxZoom = 2
		viewer.setZoom(2)
		viewer.zoomIn()
		expect(viewer.currentZoom).toBe(2)
		viewer.setZoom(0.1)
		viewer.zoomOut()
		expect(viewer.currentZoom).toBeCloseTo(0.1)
		view.dispose()
	})

	test('padding applies per axis and reveal moves only the necessary distance', () => {
		let area = innerBox(new Box(0, 0, 200, 100), [10, 20, 30, 40])
		expect(area).toEqual(new Box(40, 10, 140, 60))
		let next = reveal(Matrix.i(), new Box(30, 60, 20, 25), area)
		expect([next.e, next.f]).toEqual([10, -15])
		expect(reveal(next.clone(), new Box(30, 60, 20, 25), area)).toEqual(next)
	})

	test('a half turn never collapses the camera', () => {
		let end = Matrix.i().rotateSelf(Math.PI).translateSelf(40, 20)
		let mid = ViewerAnimation.interpolate(Matrix.i(), end, 0.5)
		expect(mid.getDeterminant()).toBeCloseTo(1)
		expect(mid.e).toBeCloseTo(20)
		expect(mid.b).toBeCloseTo(1)
	})

	test('superseded interactive handles cannot move or finish the new operation', () => {
		let animation = new ViewerAnimation()
		let apply = vi.fn()
		let end = vi.fn()
		let old = animation.interactive(Matrix.i(), apply, end)
		let current = animation.interactive(Matrix.i(), apply, end)
		old.update(Matrix.i())
		old.end()
		expect(animation.running).toBe(true)
		current.update(Matrix.i())
		current.end()
		current.end()
		expect(apply).toHaveBeenCalledOnce()
		expect(end).toHaveBeenCalledOnce()
	})

	test('inertia ignores zero acceleration and stale samples', () => {
		let motion = new InertialMovement()
		motion.add(new Point(5, 0), 5)
		motion.add(new Point(25, 0), 25)
		expect(motion.resolve(0, 25)).toBeNull()
		expect(motion.resolve(0.01, 200)).toBeNull()
		expect(motion.resolve(0.01, 25)?.duration).toBe(100)
		motion.reset()
		expect(motion.resolve()).toBeNull()
	})
})


describe('editing interactions', () => {
	test('capture remains until the last pending candidate releases its pointer', () => {
		let interactions = new ViewInteractions()
		let first = vi.fn()
		let second = vi.fn()
		interactions.$register(7, {$priority: 2, cancel: first, $ready: () => true})
		interactions.$register(7, {$priority: 1, cancel: second, $ready: () => true})

		expect(interactions.release(7, first)).toBe(true)
		expect(interactions.release(7, first)).toBe(true)
		expect(interactions.release(7, second)).toBe(false)
		expect(interactions.release(7, second)).toBe(false)
	})

	test('pending hold allows pan and cleanup releases remaining candidates', () => {
		let interactions = new ViewInteractions()
		let hold = vi.fn()
		let pan = vi.fn()
		interactions.$register(4, {$priority: 2, cancel: hold, $ready: () => false})
		interactions.$register(4, {$priority: 0, cancel: pan, $ready: () => true})
		expect(interactions.$canClaim(4, pan, 5, false)).toBe(true)
		expect(interactions.acquire(4, pan)).toBe(true)
		expect(hold).toHaveBeenCalledOnce()
		interactions.release(4, pan)
		expect(interactions.$busy(4)).toBe(false)
	})

	test('an application tool keeps ownership while pending draggers release capture', () => {
		let interactions = new ViewInteractions()
		let tool = vi.fn()
		let cancel = vi.fn(() => interactions.release(3, cancel))
		let dragger = {$priority: 2, cancel, $ready: () => true}

		interactions.$register(3, dragger)
		expect(interactions.acquire(3, tool)).toBe(true)
		expect(cancel).toHaveBeenCalledOnce()
		expect(interactions.$busy(3)).toBe(true)
		expect(interactions.$register(3, dragger)).toBe(false)
		interactions.release(3, tool)
		expect(interactions.$busy(3)).toBe(false)
	})

	test('independent pointers release only their own owners', () => {
		let interactions = new ViewInteractions()
		let first = vi.fn(() => interactions.release(1, first))
		let second = vi.fn(() => interactions.release(2, second))

		expect(interactions.acquire(1, first)).toBe(true)
		expect(interactions.acquire(2, second)).toBe(true)
		expect(interactions.release(1, second)).toBe(true)
		expect(interactions.acquire(1, second)).toBe(false)
		expect(interactions.release(1, first)).toBe(false)
		interactions.cancel()
		expect(first).not.toHaveBeenCalled()
		expect(second).toHaveBeenCalledOnce()
		expect(interactions.$busy(2)).toBe(false)
	})

	test('all selection modes use the original snapshot and deduplicate hits', () => {
		let before = [1, 2]
		let query = [2, 3, 3]
		expect([...SelectionController.combine(before, query, 'replace')]).toEqual([2, 3])
		expect([...SelectionController.combine(before, query, 'add')]).toEqual([1, 2, 3])
		expect([...SelectionController.combine(before, query, 'subtract')]).toEqual([1])
		expect([...SelectionController.combine(before, query, 'toggle')]).toEqual([1, 3])
		expect(before).toEqual([1, 2])
	})

	test('resizing outwards fixes every opposing point', () => {
		let box = new Box(20, 30, 100, 60)
		for (let direction of [...Direction.StraightDirections, ...Direction.ObliqueDirections]) {
			let next = resizeBox(box, direction, direction.toVector())
			expect(next.anchorPointAt(direction.opposite)).toEqual(box.anchorPointAt(direction.opposite))
		}
	})

	test('continuous edge targets respect side modes and hidden markers', async () => {
		let scene = new PaintScene()
		let handles = new ResizeHandles()
		handles.configure({mode: ResizeMode.VerticalSides, showHandles: false, edgeHitSize: 16})
		handles.updateBox(new Box(0, 0, 100, 50), Matrix.i().rotateSelf(1))
		scene.mount(handles)
		await scene.untilRendered()
		let hits = [...handles.directions].filter(([hit]) => hit.visible)
		expect(hits.map(([, direction]) => direction)).toEqual(expect.arrayContaining([Direction.Top, Direction.Bottom]))
		expect(hits.length).toBe(2)
		handles.mode = ResizeMode.None
		handles.updateBox(new Box(0, 0, 100, 50), Matrix.i())
		await scene.untilRendered()
		expect([...handles.directions.keys()].some(hit => hit.visible)).toBe(false)
		expect(handles.outline!.visible).toBe(true)
		scene.dispose()
	})
})
