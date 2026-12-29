import './setup'
import {describe, expect, test} from 'vitest'
import {Box, Direction, Matrix} from 'ff-kit'
import {PaintComponent, PaintScene, Rect, ResizeHandles, ResizeMode, draggable, paint, resizeBox} from 'lupos.paint'


/** Exercise the lexical binding through the actual compiler and connection callbacks. */
class DraggableItem extends PaintComponent {

	/** Binding reference exposed while mounted. */
	current: draggable | null = null

	/** Toggle capture independently of mounting. */
	active = true

	protected override render() {
		return paint`<Rect :draggable=${this.active} :ref.binding=${this.current} />`
	}
}


describe('view controls', () => {
	test('drag sources follow binding updates and disconnect', async () => {
		let item = new DraggableItem()
		let scene = new PaintScene()
		scene.mount(item)
		await scene.untilRendered()
		let binding = item.current!
		expect(binding.dragger).toBeDefined()
		item.active = false
		await scene.untilRendered()
		expect(binding.dragger).toBeUndefined()
		item.active = true
		await scene.untilRendered()
		expect(binding.dragger).toBeDefined()
		scene.dispose()
		expect(binding.dragger).toBeUndefined()
	})

	test('fixed opposite corner, centered resize and aspect limits', () => {
		let box = new Box(10, 10, 80, 40)
		let delta = {x: 10, y: 5}
		expect(resizeBox(box, Direction.TopLeft, delta)).toEqual(new Box(20, 15, 70, 35))
		expect(resizeBox(box, Direction.BottomRight, delta, {centered: true})).toEqual(new Box(0, 5, 100, 50))
		expect(resizeBox(box, Direction.Right, delta, {
			aspectRatio: 2,
			maxSize: {width: 110, height: 42},
		})).toEqual(new Box(10, 9, 84, 42))
		expect(box).toEqual(new Box(10, 10, 80, 40))
	})

	test('interior, exterior and conflicting limits', () => {
		let box = new Box(0, 0, 80, 40)
		let delta = {x: -100, y: 100}
		expect(resizeBox(box, Direction.BottomRight, delta, {
			minBox: new Box(10, 10, 20, 20),
			maxBox: new Box(0, 0, 90, 50),
		})).toEqual(new Box(0, 0, 30, 50))
		expect(resizeBox(box, Direction.Left, delta, {
			minSize: {width: 100, height: 20},
			maxBox: box,
		})).toEqual(box)
	})

	test('handles keep fixed hit sizes after projection', () => {
		let handles = new ResizeHandles()
		handles.mode = ResizeMode.Corners
		handles.updateBox(new Box(0, 0, 10, 10), Matrix.i().scaleSelf(3))
		let visible = [...handles.directions.keys()].filter(hit => hit.visible)
		expect(visible).toHaveLength(4)
		for (let hit of visible) {
			expect(hit.transform.a).toBe(1)
		}
	})
})
