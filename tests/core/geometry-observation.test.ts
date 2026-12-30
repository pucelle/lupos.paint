import './setup'
import {NotificationKey} from '../../out/core/notification-keys.js'
import {Direction, Matrix} from 'ff-kit'
import {computed, Effector, hasSubscribers, runTracked, trackGetOne, untrack, UpdateQueue} from 'lupos'
import {expect, test, vi} from 'vitest'
import {
	CurvePath, fade, fly, Line, Mask, MemoryRenderer, paint, PaintComment, PaintComponent, PaintElement,
	PaintGroup, PaintNode, PaintScene, Path, Rect, Row, Stack, Transition,
} from 'lupos.paint'


/** Two independently replaceable endpoints in the connector's coordinate system. */
class Connector extends PaintComponent {

	/** Start of the line. */
	from: PaintElement | null = null

	/** End of the line. */
	to: PaintElement | null = null

	/** Hide the line until both ends are available in the same scene. */
	protected override render() {
		if (!this.from?.worldVisible || !this.to?.worldVisible) {
			return null
		}

		let a = this.from.getBoxRelativeTo(this)
		let b = this.to.getBoxRelativeTo(this)
		if (!a || !b) {
			return null
		}

		return paint`<Line .x1=${a.x + a.width} .y1=${a.y} .x2=${b.x} .y2=${b.y} />`
	}
}


/** Count invalidations without adding a component or layout to the scene. */
function observe(read: () => unknown) {
	let target = {iid: 1, willUpdate: vi.fn(), update: vi.fn()}
	runTracked(target, read)
	return target
}


test('publish only outputs that differ from the first recorded values', async () => {
	let scene = new PaintScene()
	let rect = new Rect(4, 4)
	scene.mount(rect)
	await scene.untilRendered()
	let tracker = observe(() => [rect.worldVisible, rect.worldOpacity, rect.localBox])
	let changes = scene.$updater.geometry
	changes.record(rect, NotificationKey.WorldVisible, true)
	changes.record(rect, NotificationKey.WorldVisible, false)
	changes.record(rect, NotificationKey.WorldOpacity, 0)
	changes.record(rect, NotificationKey.WorldOpacity, 1)
	changes.record(rect, NotificationKey.LocalBox, rect.localBox?.clone())
	changes.publish()
	expect(tracker.willUpdate).toHaveBeenCalledOnce()
	expect(changes.lastChange).toBe('Rect.worldOpacity')
	changes.record(rect, NotificationKey.WorldVisible, false)
	changes.record(rect, NotificationKey.WorldOpacity, 0)
	changes.publish()
	expect(changes.lastChange).toBe('Rect.worldVisible, worldOpacity')
	expect(tracker.willUpdate).toHaveBeenCalledTimes(2)

	changes.record(rect, NotificationKey.WorldVisible, false)
	changes.record(rect, NotificationKey.LocalBox, null)
	changes.record(rect, NotificationKey.WorldOpacity, 0)

	// Resetting diagnostics for this pass must leave the next batch intact.
	changes.resetDiagnostic()
	expect(changes.lastChange).toBe('')
	changes.publish()
	expect(changes.lastChange).toBe('Rect.worldVisible, localBox, worldOpacity')
	expect(tracker.willUpdate).toHaveBeenCalledTimes(3)
	untrack(tracker)
	scene.dispose()
})


test('a pending world matrix keeps its original value when another output joins', async () => {
	let scene = new PaintScene()
	let rect = new Rect(1, 1)
	scene.mount(rect)
	await scene.untilRendered()

	let changes = scene.$updater.geometry
	let tracker = observe(() => [rect.worldTransform, rect.worldOpacity])
	changes.record(rect, NotificationKey.WorldTransform, Matrix.i())
	changes.record(rect, NotificationKey.WorldTransform, Matrix.i().translate(1, 2))
	changes.record(rect, NotificationKey.WorldOpacity, 0)
	changes.record(rect, NotificationKey.WorldTransform, Matrix.i().translate(3, 4))
	changes.record(rect, NotificationKey.WorldOpacity, 1)
	changes.publish()
	expect(changes.lastChange).toBe('Rect.worldOpacity')
	expect(tracker.willUpdate).toHaveBeenCalledOnce()

	changes.record(rect, NotificationKey.WorldTransform, Matrix.i().translate(2, 3))
	changes.detach(rect)
	expect(changes.lastChange).toBe('Rect.worldTransform')
	changes.publish()
	expect(tracker.willUpdate).toHaveBeenCalledTimes(2)
	untrack(tracker)
	scene.dispose()
})


test('tree edits do not subscribe the writer to membership or sibling order', async () => {
	let scene = new PaintScene()
	let group = new PaintGroup()
	let child = new PaintGroup()
	let marker = new PaintComment()
	let rect = new Rect(4, 4)
	scene.mount(group)
	group.append(marker, rect)
	await scene.untilRendered()

	let writer = observe(() => {
		group.prepend(child)
		child.after(rect)
		group.replaceChildren([marker, child])
		scene.unmount(child)
	})

	expect(hasSubscribers(scene.root)).toBe(false)
	expect(hasSubscribers(group)).toBe(false)
	expect(hasSubscribers(marker)).toBe(false)
	expect(hasSubscribers(child)).toBe(false)
	expect(hasSubscribers(rect)).toBe(false)
	untrack(writer)
	scene.dispose()
})


test('removing a sized rectangle does not observe its displayed or authored size', async () => {
	let scene = new PaintScene()
	let rect = new Rect(4, 4)
	scene.mount(rect)
	await scene.untilRendered()
	rect.$setLayoutSize(8, 6)

	let writer = observe(() => rect.remove())
	expect(hasSubscribers(rect, NotificationKey.LocalBox)).toBe(false)
	expect(hasSubscribers(rect, NotificationKey.GeometryRevision)).toBe(false)
	untrack(writer)
	expect(rect.actualWidth).toBe(4)
	expect(rect.actualHeight).toBe(4)
	scene.dispose()
})


test('geometry writes leave layout options and ancestor dimensions unobserved', async () => {

	/** A layout that also checks visibility when measuring children. */
	class VisibleRow extends Row {

		/** Excludes hidden children from measurement. */
		override $measuresChild(child: PaintElement) {
			return child.visible && super.$measuresChild(child)
		}
	}

	let scene = new PaintScene()
	let stack = new Stack()
	let row = new VisibleRow()
	let rect = new Rect(4, 4)
	row.width = 20
	row.append(rect)
	stack.append(row)
	scene.mount(stack)
	await scene.untilRendered()

	let writer = observe(() => {
		rect.width = 8
	})

	expect(hasSubscribers(rect)).toBe(false)
	expect(hasSubscribers(row)).toBe(false)
	expect(hasSubscribers(stack)).toBe(false)
	untrack(writer)

	let reader = observe(() => [rect.layout, row.width, row.height])
	rect.layout = {fill: true}
	row.width = 24
	row.height = 12
	expect(reader.willUpdate).toHaveBeenCalledTimes(3)
	untrack(reader)
	await scene.untilRendered()
	expect(rect.actualWidth).toBe(24)
	expect(rect.actualHeight).toBe(12)
	scene.dispose()
})


test('invalidating a filling child does not observe its layout options', async () => {
	let scene = new PaintScene()
	let stack = new Stack()
	let rect = new Rect(4, 4)
	rect.layout = {fill: true}
	stack.append(rect)
	scene.mount(stack)
	await scene.untilRendered()

	let writer = observe(() => rect.invalidateLayout())
	expect(hasSubscribers(rect, NotificationKey.Layout)).toBe(false)
	untrack(writer)
	scene.dispose()
})


test('scheduling mask placement does not observe the child or its consumer', async () => {
	let scene = new PaintScene()
	let child = new Rect(1, 1)
	let mask = new Mask(child)
	let rect = new Rect(4, 4)
	rect.mask = mask
	scene.mount(rect)
	await scene.untilRendered()

	let writer = observe(() => {
		child.invalidateArrangement()
		mask.invalidate()
	})

	expect(hasSubscribers(child)).toBe(false)
	expect(hasSubscribers(rect)).toBe(false)
	untrack(writer)
	await scene.untilRendered()
	expect(mask.pending).toBe(false)
	scene.dispose()
})


test('an effect removing a source does not subscribe to its pending geometry', async () => {
	let scene = new PaintScene()
	let rect = new Rect(1, 1)
	scene.mount(rect)
	await scene.untilRendered()

	let listener = observe(() => rect.layoutOffset)
	let remove = vi.fn(() => rect.remove())
	let effect = new Effector(remove)

	try {
		rect.$setLayoutOffset(8, 4)
		effect.connect()
		await UpdateQueue.untilComplete()
		expect(listener.willUpdate).toHaveBeenCalled()
		untrack(listener)

		expect(hasSubscribers(rect, 'layoutOffset')).toBe(false)
		rect.$setLayoutOffset(3, 2)
		await UpdateQueue.untilComplete()
		expect(remove).toHaveBeenCalledOnce()
	}
	finally {
		effect.disconnect()
		untrack(listener)
		scene.dispose()
	}
})


test('record only observed outputs and keep writes made during publication for the next batch', async () => {
	let scene = new PaintScene()
	let rect = new Rect(4, 4)
	scene.mount(rect)
	await scene.untilRendered()
	let changes = scene.$updater.geometry
	let record = vi.spyOn(changes, 'record')
	rect.width = 10
	await scene.untilRendered()
	expect(record).not.toHaveBeenCalled()

	let first = observe(() => rect.worldVisible)
	let second = observe(() => rect.worldOpacity)
	first.willUpdate.mockImplementationOnce(() => changes.record(rect, NotificationKey.WorldOpacity, 0))
	changes.record(rect, NotificationKey.WorldVisible, false)
	changes.publish()
	expect(second.willUpdate).not.toHaveBeenCalled()
	changes.publish()
	expect(second.willUpdate).toHaveBeenCalledOnce()
	untrack(first)
	untrack(second)
	scene.dispose()
})


test('nested publication preserves the outer batch and later writes', () => {
	let scene = new PaintScene()
	let changes = scene.$updater.geometry
	let a = new Rect(1, 1)
	let b = new Rect(1, 1)
	let first = observe(() => a.worldVisible)
	let nested = observe(() => a.worldOpacity)
	let last = observe(() => b.worldVisible)
	let order: string[] = []

	first.willUpdate.mockImplementationOnce(() => {
		order.push('first')
		changes.record(a, NotificationKey.WorldOpacity, 0)
		changes.publish()
	})
	nested.willUpdate.mockImplementationOnce(() => {
		order.push('nested')
		changes.record(a, NotificationKey.WorldVisible, false)
	})
	last.willUpdate.mockImplementationOnce(() => order.push('last'))

	changes.record(a, NotificationKey.WorldVisible, false)
	changes.record(b, NotificationKey.WorldVisible, false)
	changes.publish()
	expect(order).toEqual(['first', 'nested', 'last'])
	expect(first.willUpdate).toHaveBeenCalledOnce()

	changes.publish()
	expect(first.willUpdate).toHaveBeenCalledTimes(2)
	untrack(first)
	untrack(nested)
	untrack(last)
	scene.dispose()
})


test('shared world matrices record only the observed transform keys', async () => {
	let scene = new PaintScene()
	let rect = new Rect(1, 1)
	scene.mount(rect)
	await scene.untilRendered()

	let record = vi.spyOn(scene.$updater.geometry, 'record')
	let tracker = observe(() => rect.worldTransform)
	let x = 0

	/** Inspect only this element, excluding ancestor bounds. */
	async function recordedKeys() {
		record.mockClear()
		rect.transform = Matrix.i().translate(++x, 0)
		await scene.untilRendered()
		return record.mock.calls.filter(([node]) => node === rect).map(([, key]) => key).sort()
	}

	expect(await recordedKeys()).toEqual(['worldTransform'])
	runTracked(tracker, () => rect.targetWorldTransform)
	expect(await recordedKeys()).toEqual(['targetWorldTransform'])
	runTracked(tracker, () => trackGetOne(rect, ''))
	expect(await recordedKeys()).toEqual(['targetWorldTransform', 'worldTransform'])
	untrack(tracker)
	expect(await recordedKeys()).toEqual([])
	record.mockRestore()
	scene.dispose()
})


test('coincident world transforms recheck subscriptions at publication', async () => {
	let scene = new PaintScene()
	let rect = new Rect(1, 1)
	scene.mount(rect)
	await scene.untilRendered()
	let first = observe(() => rect.worldTransform)
	let second = observe(() => rect.targetWorldTransform)
	rect.transform = Matrix.i().translate(7, 9)
	await scene.untilRendered()
	expect(first.willUpdate).toHaveBeenCalledOnce()
	expect(second.willUpdate).toHaveBeenCalledOnce()
	untrack(first)
	rect.transform = Matrix.i().translate(9, 9)
	await scene.untilRendered()
	expect(first.willUpdate).toHaveBeenCalledOnce()
	expect(second.willUpdate).toHaveBeenCalledTimes(2)
	untrack(second)
	scene.dispose()
})


test('internal placement reads leave public geometry reactive', async () => {
	let scene = new PaintScene()
	let group = new PaintGroup()
	let rect = new Rect(4, 2)
	group.append(rect)
	scene.mount(group)
	await scene.untilRendered()
	let internal = observe(() => [rect.$authoredTransform, group.$targetLocalBox])
	let external = observe(() => [rect.transform, group.targetLocalBox])
	rect.transform = Matrix.i().translate(5, 6)
	await scene.untilRendered()
	expect(internal.willUpdate).not.toHaveBeenCalled()
	expect(external.willUpdate).toHaveBeenCalled()
	untrack(internal)
	untrack(external)
	scene.dispose()
})


test('translated relative boxes are independent snapshots across repeated destination reads', async () => {
	let scene = new PaintScene()
	let source = new Rect(5, 7)
	let destination = new Rect(1, 1)
	scene.root.append(source, destination)
	source.setTranslation(10, 12)
	destination.setTranslation(3, 4)
	await scene.untilRendered()

	let box = source.getBoxRelativeTo(destination)!
	box.x = -50
	expect(source.getBoxRelativeTo(destination)?.x).toBe(7)
	expect(source.localBox?.x).toBe(0)
	destination.setTranslation(5, 4)
	await scene.untilRendered()
	expect(source.getBoxRelativeTo(destination)?.x).toBe(5)
	expect(box.x).toBe(-50)
	scene.dispose()
})


test('setTranslation retains the linear part and previous snapshots', async () => {
	let scene = new PaintScene()
	let rect = new Rect(4, 2)
	rect.transform = new Matrix(2, -1, 3, 4, 5, 6)
	scene.mount(rect)
	await scene.untilRendered()
	let previous = rect.worldTransform
	let authored = observe(() => rect.transform)
	let world = observe(() => rect.worldTransform)
	rect.setTranslation(-7, 8)
	expect(authored.willUpdate).toHaveBeenCalledOnce()
	expect(world.willUpdate).not.toHaveBeenCalled()

	let snapshot = rect.transform
	rect.setTranslation(-7, 8)
	await scene.untilRendered()
	expect(rect.transform).toBe(snapshot)
	expect(previous).toEqual(new Matrix(2, -1, 3, 4, 5, 6))
	expect(rect.worldTransform).toEqual(new Matrix(2, -1, 3, 4, -7, 8))
	expect(authored.willUpdate).toHaveBeenCalledOnce()
	expect(world.willUpdate).toHaveBeenCalledOnce()

	// The second translation cancels the first before world transforms are recomputed.
	rect.setTranslation(10, 20)
	rect.setTranslation(-7, 8)
	await scene.untilRendered()
	expect(authored.willUpdate).toHaveBeenCalledTimes(3)
	expect(world.willUpdate).toHaveBeenCalledOnce()
	untrack(authored)
	untrack(world)
	scene.dispose()
})


test('both endpoints settle before either renderer presents a frame', async () => {
	let first = new MemoryRenderer()
	let second = new MemoryRenderer()
	let scene = new PaintScene(first, second)
	let link = new Connector()
	let left = new PaintGroup()
	let right = new PaintGroup()
	let a = link.from = new Rect(10, 4)
	let b = link.to = new Rect(15, 6)
	left.append(a)
	right.append(b)
	right.transform = Matrix.i().translate(60, 8)
	scene.mount(link)
	scene.root.append(left, right)
	await scene.untilRendered()
	let line = link.children[0] as Line
	expect([line.x1, line.x2]).toEqual([10, 60])
	expect(first.frames).toHaveLength(1)
	expect(second.frames).toHaveLength(1)

	let update = vi.spyOn(link, 'update')
	left.transform = Matrix.i().translate(5, 3)
	right.transform = Matrix.i().translate(70, 9)
	a.width = 12
	await scene.untilRendered()
	expect(update).toHaveBeenCalledTimes(1)
	expect([line.x1, line.y1, line.x2, line.y2]).toEqual([17, 3, 70, 9])
	expect(first.frames).toHaveLength(2)
	expect(second.frames).toHaveLength(2)

	right.append(a)
	await scene.untilRendered()
	expect(line.x1).toBe(82)
	left.append(a)
	left.visible = false
	await scene.untilRendered()
	expect(link.children).toHaveLength(0)
	left.visible = true
	b.remove()
	await scene.untilRendered()
	expect(link.children).toHaveLength(0)
	right.append(b)
	await scene.untilRendered()
	expect(link.children).toHaveLength(1)

	let replacement = new Rect(20, 5)
	left.append(replacement)
	link.from = replacement
	await scene.untilRendered()
	expect((link.children[0] as Line).x1).toBe(25)
	update.mockClear()
	a.width = 22
	await scene.untilRendered()
	expect(update).not.toHaveBeenCalled()
	link.remove()
	await scene.untilRendered()
	expect(hasSubscribers(replacement, 'worldTransform')).toBe(false)
	replacement.width = 30
	scene.mount(link)
	await scene.untilRendered()
	expect((link.children[0] as Line).x1).toBe(35)
	scene.dispose()
})


test('replacing rendered nodes does not invalidate relative box reads', async () => {
	let scene = new PaintScene()
	let source = new Rect(10, 5)

	/** Return a new primitive on each pass, including the first resolved placement. */
	class Marker extends PaintComponent {
		protected override render() {
			let box = source.getBoxRelativeTo(this)
			return box ? new Rect(box.width, 2) : null
		}
	}

	let marker = new Marker()
	scene.mount(source)
	scene.mount(marker)
	await scene.untilRendered()
	expect(marker.localBox?.width).toBe(10)
	let update = vi.spyOn(marker, 'update')
	source.width = 11
	await scene.untilRendered()
	expect(update).toHaveBeenCalledTimes(1)
	expect(marker.localBox?.width).toBe(11)
	scene.dispose()
})


test('computed properties reconnect to stable layout outputs without a layout revision', async () => {
	let scene = new PaintScene()
	let source = new Rect(7, 5)
	let reads = vi.fn()

	/** Mirror the allocated width without reading the authored width. */
	class Mirror extends PaintComponent {

		/** Derive a size from the last completed layout. */
		@computed
		get size() {
			reads()
			return (source.layoutBox?.width ?? 0) * 2
		}

		protected override render() {
			return paint`<Rect .width=${this.size} .height=${4} />`
		}
	}

	let mirror = new Mirror()
	scene.mount(source)
	scene.mount(mirror)
	await scene.untilRendered()
	expect(mirror.localBox?.width).toBe(14)
	let box = source.localBox
	reads.mockClear()
	source.invalidateLayout()
	source.rx = 2
	await scene.untilRendered()
	expect(source.layoutBox).toBe(box)
	expect(reads).not.toHaveBeenCalled()
	source.width = 9
	await scene.untilRendered()
	expect(mirror.localBox?.width).toBe(18)
	mirror.remove()
	await scene.untilRendered()
	source.width = 14
	await scene.untilRendered()
	scene.mount(mirror)
	await scene.untilRendered()
	expect(mirror.localBox?.width).toBe(28)
	scene.dispose()
})


test('frame, overflow, inner box, placement and shared anchor change independently', async () => {
	let scene = new PaintScene()
	let stack = new Stack()
	let back = new Rect()
	let body = new Rect(8, 6)
	stack.width = 60
	stack.height = 30
	back.layout = {fill: true}
	stack.append(back, body)
	scene.mount(stack)
	await scene.untilRendered()
	let frame = observe(() => stack.layoutBox)
	let bounds = observe(() => stack.localBox)
	let content = observe(() => stack.contentBox)
	let anchor = observe(() => stack.alignedAnchor)
	let offset = observe(() => body.layoutOffset)
	back.layout = {fill: true, margin: -4}
	await scene.untilRendered()
	expect(bounds.willUpdate).toHaveBeenCalledTimes(1)
	expect(frame.willUpdate).not.toHaveBeenCalled()
	expect(content.willUpdate).not.toHaveBeenCalled()
	expect(anchor.willUpdate).not.toHaveBeenCalled()
	stack.padding = 3
	stack.align = Direction.Center
	await scene.untilRendered()
	expect(content.willUpdate).toHaveBeenCalledTimes(1)
	expect(offset.willUpdate).toHaveBeenCalledTimes(1)
	expect(anchor.willUpdate).toHaveBeenCalledTimes(1)
	expect(frame.willUpdate).not.toHaveBeenCalled()
	stack.width = 70
	await scene.untilRendered()
	expect(frame.willUpdate).toHaveBeenCalledTimes(1)
	for (let target of [frame, bounds, content, anchor, offset]) {
		untrack(target)
	}
	scene.dispose()
})


test('logical paths observe edits independently of bounds and styling', async () => {
	let scene = new PaintScene()
	let source = new CurvePath()
	source.moveTo(0, 0)
	source.lineTo(20, 20)
	let path = new Path(source)
	let line = new Line(0, 0, 20, 20)
	let rect = new Rect(20, 20)
	scene.root.append(path, line, rect)
	await scene.untilRendered()
	let shapes = observe(() => [path.path, line.path, rect.getPath()])
	let boxes = observe(() => [path.localBox, line.localBox, rect.localBox])
	rect.fill = 'blue'
	line.stroke = 'red'
	await scene.untilRendered()
	expect(shapes.willUpdate).not.toHaveBeenCalled()
	source.lineTo(10, 10)
	path.invalidateGeometry()
	line.x1 = 20
	line.x2 = 0
	rect.rx = 4
	await scene.untilRendered()
	expect(shapes.willUpdate).toHaveBeenCalledTimes(3)
	expect(boxes.willUpdate).not.toHaveBeenCalled()
	untrack(shapes)
	untrack(boxes)
	scene.dispose()
})


test('ordinary tree reads do not subscribe to structural changes', () => {
	let group = new PaintGroup()
	let a = new Rect()
	let b = new Rect()
	group.append(a, b)

	let reader = observe(() => [
		group.children, group.childNodes, group.firstChild, group.lastChild,
		a.parent, a.scene, a.attached, a.nextSibling, b.previousSibling,
		group.contains(a), a.closest(PaintGroup), b.isDescendantOf(group),
		PaintNode.compareTreeOrder(a, b), PaintNode.sortTreeOrder([b, a]),
	])

	expect(hasSubscribers(group)).toBe(false)
	expect(hasSubscribers(a)).toBe(false)
	expect(hasSubscribers(b)).toBe(false)
	untrack(reader)
})


test('child list edits leave a rendered count unchanged until the component updates', async () => {
	let scene = new PaintScene()
	let source = new PaintGroup()

	/** Displays the number of children at the time of rendering. */
	class Counter extends PaintComponent {

		protected override render() {
			return new Rect(source.children.length, 1)
		}
	}

	let counter = new Counter()
	source.append(new Rect())
	scene.mount(source)
	scene.mount(counter)
	await scene.untilRendered()
	expect(counter.localBox?.width).toBe(1)

	source.append(new Rect())
	await scene.untilRendered()
	expect(counter.localBox?.width).toBe(1)

	counter.willUpdate()
	await scene.untilRendered()
	expect(counter.localBox?.width).toBe(2)
	scene.dispose()
})


test('relative transforms follow detached parent changes and scene membership', async () => {
	let group = new PaintGroup()
	let left = new Rect()
	let right = new Rect()
	group.append(left, right)
	let reader = observe(() => left.getTransformRelativeTo(right))
	right.remove()
	expect(reader.willUpdate).toHaveBeenCalled()
	untrack(reader)

	let scene = new PaintScene()
	scene.mount(group)
	await scene.untilRendered()
	reader = observe(() => left.getTransformRelativeTo(right))
	expect(left.getTransformRelativeTo(right)).toBeNull()
	scene.mount(right)
	expect(reader.willUpdate).toHaveBeenCalledOnce()
	await scene.untilRendered()
	expect(runTracked(reader, () => left.getTransformRelativeTo(right))).not.toBeNull()

	left.remove()
	expect(reader.willUpdate).toHaveBeenCalledTimes(2)
	expect(left.getTransformRelativeTo(right)).toBeNull()
	untrack(reader)
	scene.dispose()
})


test('relative transforms follow detached roots joining and splitting but ignore sibling order', () => {
	let root = new PaintGroup()
	let branch = new PaintGroup()
	let left = new Rect()
	let right = new Rect()
	root.append(left)
	branch.append(right)
	branch.transform = Matrix.i().translate(8, 0)

	let read = () => right.getTargetTransformRelativeTo(left)
	let reader = observe(read)
	expect(read()).toBeNull()

	root.append(branch)
	expect(reader.willUpdate).toHaveBeenCalledOnce()
	expect(runTracked(reader, read)?.e).toBe(8)

	left.after(new PaintComment())
	root.append(left)
	expect(reader.willUpdate).toHaveBeenCalledOnce()

	branch.remove()
	expect(reader.willUpdate).toHaveBeenCalledTimes(2)
	expect(read()).toBeNull()
	untrack(reader)
})


test('detached relative transforms observe authored placement and stop at the common root', () => {
	let root = new PaintGroup()
	let left = new Rect()
	let right = new Rect()
	root.append(left, right)
	let observer = observe(() => left.getTargetTransformRelativeTo(right))
	root.transform = Matrix.i().scale(2)
	expect(observer.willUpdate).not.toHaveBeenCalled()
	left.transform = Matrix.i().translate(10, 0)
	right.layout = {shift: {x: 2, y: 0}}
	expect(observer.willUpdate).toHaveBeenCalledTimes(2)
	expect(left.getTargetTransformRelativeTo(right)?.e).toBe(8)
	right.transform = Matrix.zero()
	expect(left.getTargetTransformRelativeTo(right)).toBeNull()
	untrack(observer)
})


test('unobserved measurement, authored changes and inherited outputs stay independent', async () => {
	let scene = new PaintScene()
	let group = new PaintGroup()
	let source = new Rect(15, 7)
	let query = observe(() => [source.measuredBox, source.intrinsicSizes, source.measureFor({maxWidth: 8})])
	group.append(source)
	scene.mount(group)
	await scene.untilRendered()
	let authored = observe(() => [source.transform, source.visible, source.opacity, source.layout])
	let inherited = observe(() => [source.worldTransform, source.worldVisible, source.worldOpacity])
	group.opacity = 0.5
	group.visible = false
	group.transform = Matrix.i().translate(4, 6)
	await scene.untilRendered()
	expect(inherited.willUpdate).toHaveBeenCalledTimes(1)
	expect(authored.willUpdate).not.toHaveBeenCalled()
	source.visible = false
	source.opacity = 0.5
	source.layout = {shift: {x: 2, y: 1}}
	source.transform = Matrix.i().translate(3, 2)
	source.width = 19
	await scene.untilRendered()
	expect(query.willUpdate).not.toHaveBeenCalled()
	expect(authored.willUpdate).toHaveBeenCalledTimes(4)
	expect(inherited.willUpdate).toHaveBeenCalledTimes(2)
	expect(source.worldTransform.e).toBe(9)
	expect(source.worldVisible).toBe(false)
	expect(source.worldOpacity).toBe(0.25)
	untrack(query)
	untrack(authored)
	untrack(inherited)
	scene.dispose()
})


test('feedback reports the changing output and stops before a partial presentation', async () => {
	/** The next frame can never equal the preceding frame. */
	class Grow extends PaintComponent {
		protected override render() {
			return paint`<Rect .width=${(this.localBox?.width ?? 0) + 1} .height=${2} />`
		}
	}

	let renderer = new MemoryRenderer()
	let scene = new PaintScene(renderer)
	scene.mount(new Grow())
	await expect(scene.untilRendered()).rejects.toThrow(/Last geometry change: Grow.localBox/)
	expect(renderer.frames).toHaveLength(0)
	scene.dispose()
})


test('target bounds ignore temporary ancestor motion and inherited opacity', async () => {
	let scene = new PaintScene()
	scene.transitions.manual = true
	let outer = new PaintGroup()
	let inner = new PaintGroup()
	let rect = new Rect(10, 5)
	rect.layout = {shift: {x: 3, y: 0}}
	inner.transform = Matrix.i().translate(10, 0)
	inner.append(rect)
	outer.append(inner)
	scene.mount(outer)
	await scene.untilRendered()
	let target = observe(() => [outer.targetWorldBox, rect.getTargetBoxRelativeTo(outer)])
	let current = observe(() => [outer.worldBox, rect.worldTransform, rect.worldOpacity])
	let timing = {duration: 100, easing: 'linear'} as const
	let finished = new Transition(inner).enter([fly({...timing, x: 20}), fade(timing)])
	await scene.untilRendered()
	scene.transitions.advance(50)
	await scene.untilRendered()
	expect(rect.worldOpacity).toBeCloseTo(0.5)
	expect(rect.worldTransform.e).toBeCloseTo(23)
	expect(outer.worldBox?.x).toBeCloseTo(23)
	expect(outer.targetWorldBox?.x).toBe(13)
	expect(rect.getTargetBoxRelativeTo(outer)?.x).toBe(13)
	expect(current.willUpdate).toHaveBeenCalled()
	expect(target.willUpdate).not.toHaveBeenCalled()
	scene.transitions.advance(50)
	await scene.untilRendered()
	expect(await finished).toBe(true)
	expect(target.willUpdate).not.toHaveBeenCalled()
	inner.transform = Matrix.i().translate(30, 0)
	await scene.untilRendered()
	expect(target.willUpdate).toHaveBeenCalled()
	expect(rect.targetWorldBox?.x).toBe(33)
	untrack(current)
	untrack(target)
	scene.dispose()
})
