import './setup'
import {describe, expect, test} from 'vitest'
import {Box, Direction, Matrix} from 'ff-kit'
import {PaintComponent, PaintScene, Rect, ResizeHandles, ResizeMode, SelectionRect, draggable, paint, resizeBox} from 'lupos.paint'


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

	test('selection styles and bounds update the same passive rectangle', async () => {
		let scene = new PaintScene()
		let rect = new SelectionRect({stroke: 'red', fillOpacity: 0})
		let options = {stroke: undefined, fill: 'blue', mode: 'toggle'}
		scene.mount(rect)
		await scene.untilRendered()
		let outline = rect.outline
		rect.configure(options)
		rect.strokeWidth = 3
		rect.strokeOpacity = 0.4
		rect.updateBox(new Box(7, 9, 24, 15))

		await scene.untilRendered()
		expect(rect.outline).toBe(outline)
		expect(rect.disabled).toBe(true)
		expect(rect).not.toHaveProperty('mode')
		expect(rect.transform).toEqual(Matrix.i().translateSelf(7, 9))
		expect(rect.outline).toMatchObject({
			width: 24,
			height: 15,
			stroke: 'red',
			strokeWidth: 3,
			strokeOpacity: 0.4,
			fill: 'blue',
			fillOpacity: 0,
		})
		scene.dispose()
	})

	test('styles the outline and marker borders independently without painting the hit areas', async () => {
		let scene = new PaintScene()
		let handles = new ResizeHandles({
			stroke: 'blue',
			outlineStroke: 'navy',
			handleStroke: 'teal',
			strokeWidth: 2,
			strokeOpacity: 0.6,
			fill: 'yellow',
			fillOpacity: 0,
		})
		scene.mount(handles)
		await scene.untilRendered()
		let markers = handles.children.filter((child): child is Rect => child instanceof Rect && child.disabled)

		expect(markers).toHaveLength(8)
		expect(handles.outline!.stroke).toBe('navy')
		expect(handles.outline!.strokeOpacity).toBe(0.6)
		expect(handles.outline!.strokeWidth).toBe(2)
		for (let marker of markers) {
			expect(marker.stroke).toBe('teal')
			expect(marker.strokeOpacity).toBe(0.6)
			expect(marker.strokeWidth).toBe(2)
			expect(marker.fill).toBe('yellow')
			expect(marker.fillOpacity).toBe(0)
		}

		handles.configure({outlineStroke: 'purple'})
		await scene.untilRendered()
		expect(handles.outline!.stroke).toBe('purple')
		expect(markers[0].stroke).toBe('teal')
		expect(markers[0].fill).toBe('yellow')

		handles.configure({stroke: 'green', strokeOpacity: 0})
		await scene.untilRendered()
		expect(handles.outline!.stroke).toBe('green')
		expect(markers[0].stroke).toBe('green')
		expect(markers[0].strokeOpacity).toBe(0)
		scene.dispose()
	})

	test('direct style assignments update existing markers without changing the hit targets', async () => {
		let scene = new PaintScene()
		let handles = new ResizeHandles({stroke: 'blue', fill: 'yellow'})
		expect(handles.stroke).toBe('blue')
		expect(handles.handleStroke).toBe('blue')
		expect(handles.outlineStroke).toBe('blue')
		expect(handles.fill).toBe('yellow')

		scene.mount(handles)
		await scene.untilRendered()
		let targets = [...handles.directions.keys()]
		expect(targets).toHaveLength(12)
		handles.outlineStroke = 'red'
		handles.handleStroke = 'teal'
		handles.strokeWidth = 3
		handles.strokeOpacity = 0
		handles.fill = 'green'
		handles.fillOpacity = 0.4
		let options = {hitSize: 20, fill: undefined, previewOpacity: 0.5}
		handles.configure(options)
		await scene.untilRendered()
		expect(handles.hitSize).toBe(20)
		expect(handles).not.toHaveProperty('previewOpacity')

		expect(handles.outline!.stroke).toBe('red')
		expect(handles.outline!.strokeWidth).toBe(3)
		expect(handles.outline!.strokeOpacity).toBe(0)
		expect(handles.handleStroke).toBe('teal')
		expect(handles.fill).toBe('green')
		expect(handles.fillOpacity).toBe(0.4)

		let markers = handles.children.filter((child): child is Rect => child instanceof Rect && child.disabled)
		expect(markers).toHaveLength(8)
		for (let marker of markers) {
			expect(marker.stroke).toBe('teal')
			expect(marker.strokeWidth).toBe(3)
			expect(marker.strokeOpacity).toBe(0)
			expect(marker.fill).toBe('green')
			expect(marker.fillOpacity).toBe(0.4)
		}

		handles.stroke = 'blue'
		await scene.untilRendered()
		expect([...handles.directions.keys()]).toEqual(targets)
		expect(handles.outlineStroke).toBe('blue')
		expect(handles.handleStroke).toBe('blue')
		expect(markers[0].stroke).toBe('blue')

		for (let hit of handles.directions.keys()) {
			if (hit instanceof Rect) {
				expect(hit.fill).toBe('transparent')
				expect(hit.stroke).toBeNull()
			}
		}
		scene.dispose()
	})

	test('handles keep fixed hit sizes after projection', async () => {
		let scene = new PaintScene()
		let handles = new ResizeHandles()
		handles.mode = ResizeMode.Corners
		handles.updateBox(new Box(0, 0, 10, 10), Matrix.i().scaleSelf(3))
		scene.mount(handles)
		await scene.untilRendered()
		let visible = [...handles.directions.keys()].filter(hit => hit.visible)
		expect(visible).toHaveLength(4)
		for (let hit of visible) {
			expect(hit.transform.a).toBe(1)
			expect((hit as Rect).width).toBe(handles.hitSize)
		}

		handles.mode = ResizeMode.Sides
		await scene.untilRendered()
		expect([...handles.directions.keys()].filter(hit => hit.visible)).toHaveLength(8)
		scene.dispose()
	})
})
