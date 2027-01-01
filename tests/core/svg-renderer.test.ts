import './setup'
import {describe, expect, test, vi} from 'vitest'
import {Box, Matrix} from 'ff-kit'
import {Column, Line, MemoryRenderer, PaintComment, PaintComponent, PaintDamage, PaintGroup, PaintScene, PaintViewport, Rect, Row, Text, paint} from 'lupos.paint'
import {createTarget} from './svg-host'


/** Compiled with the production template and tracking transforms. */
class Chart extends PaintComponent {

	/** Replacing records with the same keys should retain native row identities. */
	values = [
		{id: 1, name: 'A', value: 120},
		{id: 2, name: 'B', value: 80},
		{id: 3, name: 'C', value: 160},
	]

	protected override render() {
		return paint`
			<Column .gap=${8}>
				<lu:for ${item} of ${this.values} key="id">
					<Row .gap=${12}>
						<Text>${item.name}</Text>
						<Rect .width=${item.value} .height=${24} .fill="steelblue" .rx=${4} />
					</Row>
				</lu:for>
			</Column>
		`
	}
}


describe('SVG presentation', () => {
	test('direct line updates retain the native path and serializer precision', async () => {
		let target = createTarget({width: 100, height: 100})
		let scene = new PaintScene(target)
		let line = new Line(1.23456, 3, 8, 9)
		let getPath = vi.spyOn(line, 'getPath')
		scene.mount(line)
		await scene.untilRendered()
		let el = target.getElement(line)!
		expect(el.getAttribute('d')).toBe('M1.2346 3L8 9')
		expect(getPath).not.toHaveBeenCalled()
		line.setEndpoints(0, 0, 20, 0)
		line.reshape = {partial: [0.25, 0.75]}
		await scene.untilRendered()
		expect(target.getElement(line)).toBe(el)
		expect(el.getAttribute('d')).toBe('M5 0L15 0')
		scene.dispose()
	})

	test('coordinate writes skip paint and input work until roles or eligibility change', async () => {
		let target = createTarget({width: 100, height: 100})
		let scene = new PaintScene(target)
		let line = new Line(1, 1, 20, 2)
		scene.mount(line)
		await scene.untilRendered()
		let el = target.getElement(line)!
		let read = vi.spyOn(el, 'getAttribute')
		line.x2 = 30
		line.setTranslation(3, 4)
		await scene.untilRendered()
		expect(read).not.toHaveBeenCalled()
		read.mockRestore()
		expect(el.getAttribute('d')).toBe('M1 1L30 2')
		expect(el.getAttribute('transform')).toBe(line.transform.toString())

		// Repeated values still repair a native edit on the next synchronization.
		el.setAttribute('d', 'M0 0')
		line.invalidateGeometry()
		await scene.untilRendered()
		expect(el.getAttribute('d')).toBe('M1 1L30 2')

		line.reshape = {gradientStroking: {startWidth: 2, endWidth: 4}}
		await scene.untilRendered()
		expect(el.getAttribute('stroke')).toBe('none')
		line.reshape = null
		await scene.untilRendered()
		expect(el.getAttribute('stroke')).toBe('black')
		line.transform = new Matrix(1, 1, 1, 1, 4, 6)
		await scene.untilRendered()
		expect(el.getAttribute('pointer-events')).toBe('none')
		line.transform = Matrix.i()
		await scene.untilRendered()
		expect(el.getAttribute('pointer-events')).toBeNull()
		scene.dispose()
	})

	test('pan reuses leaf bounds and parent transforms skip unchanged local SVG attributes', async () => {
		let target = createTarget({width: 100, height: 100})
		let scene = new PaintScene(target)
		let group = new PaintGroup()
		let rect = new Rect(20, 10)
		let other = new Rect(10, 10)
		other.transform = Matrix.i().translate(101, 0)
		group.append(rect, other)
		scene.mount(group)
		await scene.untilRendered()

		let el = target.getElement(rect)!
		let measure = vi.spyOn(other, 'paintedBox', 'get')
		target.viewport.transform = Matrix.i().translate(-5, 0)
		await scene.untilRendered()
		expect(target.getElement(other)).not.toBeNull()
		expect(measure).not.toHaveBeenCalled()

		let read = vi.spyOn(el, 'getAttribute')
		group.transform = Matrix.i().translate(2, 0)
		await scene.untilRendered()
		expect(read).not.toHaveBeenCalled()
		group.transform = Matrix.i().translate(3, 0)
		rect.transform = Matrix.i().translate(1, 0)
		await scene.untilRendered()
		expect(el.getAttribute('transform')).toBe(rect.transform.toString())

		group.opacity = 0
		await scene.untilRendered()
		expect(el.getAttribute('pointer-events')).toBe('none')
		group.opacity = 1
		await scene.untilRendered()
		expect(el.getAttribute('pointer-events')).toBeNull()
		scene.dispose()
	})

	test('reparenting removes the previous layout transform from the retained SVG node', async () => {
		let target = createTarget({width: 100, height: 100})
		let scene = new PaintScene(target)
		let row = new Row()
		let rect = new Rect(5, 5)
		row.append(new Rect(20, 5), rect)
		scene.mount(row)
		await scene.untilRendered()
		let el = target.getElement(rect)!
		expect(el.hasAttribute('transform')).toBe(true)

		scene.mount(rect)
		await scene.untilRendered()
		expect(target.getElement(rect)).toBe(el)
		expect(el.hasAttribute('transform')).toBe(false)
		scene.dispose()
	})

	test('compiled chart updates, inserts, moves, removes, attaches and exports', async () => {
		let target = createTarget()
		let scene = new PaintScene(target)
		let chart = new Chart()
		scene.mount(chart)
		await scene.untilRendered()

		let column = chart.children[0] as Column
		let native = target.getElement(column)!
		let firstRow = column.children[0] as Row
		let first = target.getElement(firstRow)!
		let rect = target.getElement(firstRow.children[1])!
		expect(native.children.length).toBe(3)
		expect(native.textContent).toBe('ABC')
		expect(rect.getAttribute('fill')).toBe('steelblue')
		expect(rect.getAttribute('width')).toBe('120')

		let [a, b, c] = chart.values
		a = {...a, value: 90}
		let d = {id: 4, name: 'D', value: 100}
		chart.values = [a, b, c, d]
		await scene.untilRendered()
		expect(rect.getAttribute('width')).toBe('90')
		expect(native.textContent).toBe('ABCD')
		let move = vi.spyOn(native, 'insertBefore')
		chart.values = [b, c, d, a]
		await scene.untilRendered()
		expect(move).toHaveBeenCalledTimes(1)
		expect(native.lastElementChild === first).toBe(true)
		expect(native.textContent).toBe('BCDA')
		expect(target.getElement(firstRow.children[1]) === rect).toBe(true)

		let removed = column.children[1]
		chart.values = [b, d, a]
		let preview = createTarget()
		scene.addRenderer(preview)
		target.viewport.transform = Matrix.i().scale(2)
		await scene.untilRendered()
		expect(target.getElement(removed)).toBeNull()
		expect(preview.getElement(firstRow) === first).toBe(false)
		expect(preview.getElement(column)?.textContent).toBe('BDA')
		expect((await target.exportSVG()).querySelectorAll('text').length).toBe(3)
		expect(native.lastElementChild === first).toBe(true)

		move.mockClear()
		let retained = native.firstElementChild
		chart.values = [c, b, d, a]
		await scene.untilRendered()
		expect(move).toHaveBeenCalledTimes(1)
		expect(native.children[1] === retained).toBe(true)
		expect(native.textContent).toBe('CBDA')
		scene.dispose()
	})

	test('comments, reparenting, host preservation, ownership and reuse', async () => {
		let target = createTarget()
		let host = target.el
		let title = host.ownerDocument.createElementNS(host.namespaceURI, 'title')
		host.appendChild(title)
		let scene = new PaintScene(target)
		let another = new PaintScene()
		expect(() => another.addRenderer(target)).toThrow('already attached')
		let left = new PaintGroup()
		let right = new PaintGroup()
		let inner = new PaintGroup()
		let rect = new Rect(24, 20)
		let marker = new PaintComment()
		inner.append(rect, marker)
		left.append(inner)
		scene.root.append(left, right)
		await scene.untilRendered()
		let el = target.getElement(rect)
		let group = target.getElement(inner)!
		expect(group.childNodes.length).toBe(1)
		let draw = vi.spyOn(target, 'render')
		inner.prepend(marker)
		marker.data = 'changed'
		await scene.untilRendered()
		expect(draw).not.toHaveBeenCalled()

		right.append(inner)
		await scene.untilRendered()
		expect(target.getElement(rect) === el).toBe(true)
		expect(group.parentNode === target.getElement(right)).toBe(true)
		expect(target.getElement(left)!.children.length).toBe(0)
		right.remove()
		await scene.untilRendered()
		expect(target.getElement(rect)).toBeNull()
		scene.removeRenderer(target)
		expect(host.childNodes.length).toBe(1)
		expect(host.firstChild === title).toBe(true)
		another.addRenderer(target)
		another.mount(inner)
		await another.untilRendered()
		expect(target.getElement(rect)?.localName).toBe('rect')
		scene.dispose()
		another.dispose()
	})

	test('an ancestor and descendant can swap places in one update', async () => {
		let target = createTarget()
		let scene = new PaintScene(target)
		let outer = new PaintGroup()
		let inner = new PaintGroup()
		outer.append(inner)
		scene.mount(outer)
		await scene.untilRendered()
		let a = target.getElement(outer)!
		let b = target.getElement(inner)!

		inner.opacity = 0.5
		scene.mount(inner)
		inner.append(outer)
		await scene.untilRendered()
		expect(a.parentNode === b).toBe(true)
		expect(b.parentNode === target.getElement(scene.root)).toBe(true)
		scene.dispose()
	})

	test('only changed attributes are written, and group effects stay local', async () => {
		let target = createTarget()
		let scene = new PaintScene(target)
		let group = new PaintGroup()
		let rect = new Rect(30, 20, 'red')
		rect.layout = {shift: {x: 4, y: 8}}
		group.append(rect)
		scene.mount(group)
		await scene.untilRendered()
		let el = target.getElement(rect)!
		let parent = target.getElement(group)!
		let write = vi.spyOn(el, 'setAttribute')
		expect(el.getAttribute('transform')).toBe(Matrix.i().translate(4, 8).toString())
		rect.fill = 'blue'
		group.transform = Matrix.i().translate(10, 20)
		group.opacity = 0.5
		group.visible = false
		await scene.untilRendered()
		expect(write.mock.calls).toEqual([['fill', 'blue']])
		expect(parent.getAttribute('opacity')).toBe('0.5')
		expect(parent.getAttribute('display')).toBe('none')
		expect(parent.getAttribute('transform')).toBe(group.transform.toString())
		group.opacity = 1
		group.visible = true
		group.transform = Matrix.i()
		await scene.untilRendered()
		expect(parent.hasAttribute('opacity')).toBe(false)
		expect(parent.hasAttribute('display')).toBe(false)
		expect(parent.hasAttribute('transform')).toBe(false)
		expect(write).toHaveBeenCalledTimes(1)
		scene.dispose()
	})

	test('a failed view-only pass recovers independently on the next request', async () => {
		let target = createTarget()
		let preview = new MemoryRenderer()
		let scene = new PaintScene(target, preview)
		let rect = new Rect(8, 6)
		scene.mount(rect)
		await scene.untilRendered()
		let layer = target.getElement(scene.root)!.parentElement!
		vi.spyOn(layer, 'setAttribute').mockImplementationOnce(() => {
			throw new Error('DOM write failed')
		})
		target.viewport.transform = Matrix.i().translate(5, 3)
		await expect(scene.untilRendered()).rejects.toThrow('DOM write failed')
		scene.invalidateRenderer(target)
		await scene.untilRendered()
		expect(preview.frames).toHaveLength(1)
		expect(target.getElement(rect)?.getAttribute('width')).toBe('8')
		expect(layer.getAttribute('transform')).toBe(target.viewport.transform.toString())
		scene.dispose()
	})
})


describe('Renderer helpers', () => {
	test('maps scene coordinates and handles a non-invertible view', () => {
		let viewport = new PaintViewport()
		viewport.transform = Matrix.i().scale(2).translate(12, 16)
		let point = {x: 7, y: 4}
		expect(viewport.viewToScene(viewport.sceneToView(point))).toEqual(point)
		expect(viewport.getVisibleBox(40, 60)).toEqual(new Box(-6, -8, 20, 30))
		viewport.transform = Matrix.i().scale(0)
		expect(viewport.getVisibleBox(20, 20)).toBeNull()
		expect(() => viewport.viewToScene(point)).toThrow('singular')
	})

	test('pan is local, coalesced and skips all scene traversal within the culling margin', async () => {
		let target = createTarget()
		let preview = createTarget()
		let scene = new PaintScene(target, preview)
		let a = new Rect(10, 10)
		let b = new Rect(10, 10)
		b.transform = Matrix.i().translate(100, 0)
		target.viewport.bounds = new Box(0, 0, 50, 50)
		scene.root.append(a, b)
		await scene.untilRendered()
		expect(target.getElement(b)).toBeNull()
		expect(preview.getElement(b)?.localName).toBe('rect')
		let render = vi.spyOn(target, 'render')
		let other = vi.spyOn(preview, 'render')
		let walk = vi.spyOn(scene, 'walkElements')
		let measure = vi.spyOn(scene.root, '$measure')
		target.viewport.transform = Matrix.i().translate(-1, 0)
		target.viewport.transform = Matrix.i().translate(-3, 0)
		await scene.untilRendered()
		expect(walk).not.toHaveBeenCalled()
		expect(render).toHaveBeenCalledTimes(1)

		target.viewport.transform = Matrix.i().translate(-98, 0)
		await scene.untilRendered()
		expect(target.getElement(a)).toBeNull()
		expect(target.getElement(b)?.localName).toBe('rect')
		target.viewport.bounds = null
		await scene.untilRendered()
		expect(target.getElement(a)?.localName).toBe('rect')
		expect(target.getElement(scene.root)?.childElementCount).toBe(2)
		expect(measure).not.toHaveBeenCalled()
		expect(other).not.toHaveBeenCalled()
		scene.dispose()
	})

	test('strokes, inherited movement and direct geometry edits can cross the culling boundary', async () => {
		let target = createTarget()
		let scene = new PaintScene(target)
		let group = new PaintGroup()
		let rect = new Rect(5, 5)
		group.transform = Matrix.i().translate(21, 0)
		group.append(rect)
		target.viewport.bounds = new Box(0, 0, 20, 20)
		scene.mount(group)
		await scene.untilRendered()
		expect(target.getElement(rect)).toBeNull()

		rect.stroke = 'blue'
		rect.strokeWidth = 4
		await scene.untilRendered()
		expect(target.getElement(rect)?.localName).toBe('rect')
		group.transform = Matrix.i().translate(-10, 0)
		await scene.untilRendered()
		expect(target.getElement(rect)).toBeNull()
		rect.width = 12
		await scene.untilRendered()
		expect(target.getElement(rect)?.getAttribute('width')).toBe('12')
		expect((await target.exportSVG()).getAttribute('viewBox')).toBe('-12 -2 16 9')
		scene.dispose()
	})

	test('damage includes old and new areas without unrelated siblings', async () => {
		let damage = new PaintDamage()
		let boxes: (Box | null)[] = []
		let scene = new PaintScene({
			render(scene) {
				boxes.push(damage.update(scene))
			},
			clear() {
				damage.clear()
			},
		})

		let rect = new Rect(10, 12, 'orange')
		let far = new Rect(5, 5, 'black')
		far.transform = Matrix.i().translate(500, 0)
		scene.root.append(rect, far)
		await scene.untilRendered()
		expect(boxes.pop()).toEqual(new Box(0, 0, 505, 12))
		rect.transform = Matrix.i().translate(5, 5)
		await scene.untilRendered()
		expect(boxes.pop()).toEqual(new Box(0, 0, 15, 17))
		rect.fill = 'blue'
		await scene.untilRendered()
		expect(boxes.pop()).toEqual(new Box(5, 5, 10, 12))
		rect.remove()
		await scene.untilRendered()
		expect(boxes.pop()).toEqual(new Box(5, 5, 10, 12))
		scene.mount(rect)
		await scene.untilRendered()
		expect(boxes.pop()).toEqual(new Box(5, 5, 10, 12))
		scene.dispose()
	})
})

test('attachment callbacks see the registered renderer and can release it immediately', () => {
	let scene = new PaintScene()
	let target = createTarget()
	target.once('attached', owner => {
		owner.addRenderer(target)
		expect(owner.renderers).toEqual([target])
		owner.removeRenderer(target)
	})

	scene.addRenderer(target)
	expect(scene.renderers).toHaveLength(0)
	expect(target.scene).toBeNull()

	target.once('attached', owner => owner.dispose())
	scene.addRenderer(target)
	expect(scene.disposed).toBe(true)
	expect(scene.renderers).toHaveLength(0)
	expect(target.scene).toBeNull()
})

test('panning across boundaries retains visible graphics and applies concurrent edits', async () => {
	let target = createTarget()
	let scene = new PaintScene(target)
	let left = new Rect(10, 10)
	let center = new Rect(10, 10)
	let right = new Rect(10, 10)
	center.transform = Matrix.i().translate(15, 0)
	right.transform = Matrix.i().translate(32, 0)
	target.viewport.bounds = new Box(0, 0, 20, 20)
	scene.root.append(left, center, right)
	await scene.untilRendered()
	let retained = target.getElement(center)

	target.viewport.transform = Matrix.i().translate(-12, 0)
	await scene.untilRendered()
	expect(target.getElement(left)).toBeNull()
	expect(target.getElement(center)).toBe(retained)
	expect(target.getElement(right)).not.toBeNull()

	left.transform = Matrix.i().translate(18, 0)
	target.viewport.transform = Matrix.i().translate(-11, 0)
	await scene.untilRendered()
	expect(target.getElement(left)).not.toBeNull()
	expect(target.getElement(right)).toBeNull()
	expect(target.getElement(center)).toBe(retained)
	scene.dispose()
})
