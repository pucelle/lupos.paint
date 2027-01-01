import './setup'
import {beforeAll, describe, expect, test, vi} from 'vitest'
import {Box, Matrix} from 'ff-kit'
import {
	CanvasRenderer, CanvasRendererOptions, ClipPath, CurvePath, CurvePathGroup, Image, Line, LinearGradient,
	MemoryRenderer, PaintDamage, PaintGroup, PaintScene, Path, Rect, Text, Transition, fade,
} from 'lupos.paint'


/** Capture path construction independently of browser rasterization. */
class PathProbe {

	/** Path segments in construction order. */
	readonly calls: number[][] = []

	/** Record a rectangle or device clip. */
	rect(...values: number[]) {
		this.calls.push(values)
	}

	/** First point of an open path. */
	moveTo(...values: number[]) {
		this.calls.push(values)
	}

	/** End of a straight segment. */
	lineTo(...values: number[]) {
		this.calls.push(values)
	}

	/** Closed clip geometry. */
	closePath() {}
}


beforeAll(() => {
	vi.stubGlobal('Path2D', PathProbe)
})


/** Record actual drawing operations and handle reuse without requiring a DOM in Node. */
function createTarget(options: CanvasRendererOptions = {}) {
	let context = {
		save: vi.fn(),
		restore: vi.fn(),
		setTransform: vi.fn(),
		resetTransform: vi.fn(),
		clearRect: vi.fn(),
		clip: vi.fn(),
		fill: vi.fn(),
		fillRect: vi.fn(),
		stroke: vi.fn(),
		setLineDash: vi.fn(),
		fillText: vi.fn(),
		createLinearGradient: vi.fn(() => ({addColorStop: vi.fn()})),
	}

	let host = {
		width: 200,
		height: 100,
		style: {},
		ownerDocument: {defaultView: {devicePixelRatio: 1}},
		getContext: () => context,
	} as unknown as HTMLCanvasElement

	let renderer = new CanvasRenderer(host, options)
	return {renderer, context, host}
}


describe('Canvas presentation', () => {
	test('draws untouched lines directly and honors later in-place path changes', async () => {
		let {renderer, context} = createTarget()
		let scene = new PaintScene(renderer)
		let line = new Line(3, 5, 25, 20)
		let getPath = vi.spyOn(line, 'getPath')
		scene.mount(line)
		await scene.untilRendered()
		expect(getPath).not.toHaveBeenCalled()
		expect(context.stroke.mock.calls.at(-1)![0].calls).toEqual([[3, 5], [25, 20]])
		line.path.lineTo(40, 25)
		line.invalidateGeometry()
		await scene.untilRendered()
		expect(context.stroke.mock.calls.at(-1)![0].calls.at(-1)).toEqual([40, 25])
		scene.dispose()
	})

	test('physical size, independent viewport and reattachment', async () => {
		let {renderer, context, host} = createTarget({pixelRatio: 2})
		let peer = new MemoryRenderer()
		let scene = new PaintScene(renderer, peer)
		let other = new PaintScene()
		expect(() => other.addRenderer(renderer)).toThrow('already attached')
		let rect = new Rect(20, 10)
		scene.mount(rect)
		await scene.untilRendered()
		expect(host.width).toBe(400)
		expect(host.style.width).toBe('200px')
		expect(context.fill).toHaveBeenCalledTimes(1)

		renderer.viewport.transform = Matrix.i().scale(2).translate(3, 4)
		renderer.resize(100, 80, 1.5)
		expect(host.width).toBe(400)
		await scene.untilRendered()
		expect(host.width).toBe(150)
		expect(host.height).toBe(120)
		expect(context.setTransform).toHaveBeenLastCalledWith(3, 0, 0, 3, 4.5, 6)
		expect(peer.frames.length).toBe(1)
		expect(() => renderer.pixelRatio = 0).toThrow(RangeError)

		scene.removeRenderer(renderer)
		await expect(renderer.exportCanvas()).rejects.toThrow('attached')
		other.addRenderer(renderer)
		other.mount(new Rect(5, 5))
		await other.untilRendered()
		expect(renderer.scene).toBe(other)
		scene.dispose()
		other.dispose()
	})

	test('input respects custom hit tests even with a precomputed scene point', async () => {
		let {renderer, host} = createTarget()
		let scene = new PaintScene(renderer)
		let rect = new Rect(10, 10)
		scene.mount(rect)
		await scene.untilRendered()

		let point = {x: 80, y: 40}
		let mapped = renderer.viewport.viewToScene(point)
		let custom = vi.spyOn(renderer, 'hitTest').mockReturnValue(rect)
		expect(renderer.$resolveEventTarget(host, point, mapped)).toBe(rect)
		expect(custom).toHaveBeenCalledWith(point)
		scene.dispose()
	})

	test('partial drawing and viewport changes skip distant sibling ranges', async () => {
		let {renderer, context} = createTarget()
		let scene = new PaintScene(renderer)
		let nodes = Array.from({length: 312}, (_, i) => {
			let rect = new Rect(3, 3)
			rect.transform = Matrix.i().translate(10 * i, 0)
			return rect
		})
		scene.root.append(...nodes)
		await scene.untilRendered()

		let bounds = vi.spyOn(PaintDamage.prototype, '$getBounds')
		context.fillRect.mockClear()
		nodes[4].fill = 'red'
		await scene.untilRendered()
		expect(context.fillRect).toHaveBeenCalledTimes(1)
		expect(bounds.mock.calls.length).toBeLessThan(100)

		bounds.mockClear()
		renderer.viewport.transform = Matrix.i().translate(-3000, 0)
		await scene.untilRendered()
		expect(bounds.mock.calls.length).toBeLessThan(100)

		bounds.mockRestore()
		context.setTransform.mockClear()
		nodes[4].transform = Matrix.i().translate(3005, 30)
		await scene.untilRendered()
		expect(context.fillRect).toHaveBeenCalledWith(5, 30, 3, 3)
		scene.dispose()
	})

	test('solid strokes share state across isolated dashed draws and reset next frame', async () => {
		let {renderer, context} = createTarget()
		let scene = new PaintScene(renderer)
		let lines = Array.from({length: 4}, (_, i) => new Line(1, i + 2, 12, i + 2))
		lines[2].strokeDashArray = [2, 1]
		lines[3].strokeWidth = 3
		scene.root.append(...lines)
		await scene.untilRendered()
		expect(context.stroke).toHaveBeenCalledTimes(4)
		expect(context.setLineDash.mock.calls).toEqual([[[]], [[2, 1]]])
		expect(context.save).toHaveBeenCalledTimes(2)
		expect(context.restore).toHaveBeenCalledTimes(2)
		context.setLineDash.mockClear()
		scene.invalidateRenderer(renderer)
		await scene.untilRendered()
		expect(context.setLineDash.mock.calls).toEqual([[[]], [[2, 1]]])
		scene.dispose()
	})

	test('plain groups and opaque fills share frame state while clips and strokes stay isolated', async () => {
		let {renderer, context} = createTarget()
		let scene = new PaintScene(renderer)
		let group = new PaintGroup()
		let a = new Rect(10, 10)
		let b = new Rect(12, 12)
		group.append(a, b)
		scene.mount(group)
		await scene.untilRendered()
		expect(context.save).toHaveBeenCalledTimes(1)
		expect(context.fillRect).toHaveBeenCalledTimes(2)
		expect(context.setTransform).not.toHaveBeenCalled()

		group.clipPath = new ClipPath(a.getPath())
		b.stroke = 'red'
		await scene.untilRendered()
		expect(context.save).toHaveBeenCalledTimes(4)
		expect(context.restore).toHaveBeenCalledTimes(4)
		scene.dispose()
	})

	test('repaints old and new extents with intersecting siblings, culls entire offscreen groups', async () => {
		let {renderer, context} = createTarget()
		let scene = new PaintScene(renderer)
		let a = new Rect(10, 10)
		let behind = new Rect(12, 12)
		let unrelated = new Rect(5, 5)

		// Keep this test on the retained Path2D route.
		a.fillOpacity = behind.fillOpacity = unrelated.fillOpacity = 0.8
		unrelated.transform = Matrix.i().translate(100, 0)
		let outside = new PaintGroup()
		outside.transform = Matrix.i().translate(400, 0)
		outside.append(new Rect(20, 20))
		scene.root.append(behind, a, unrelated, outside)
		await scene.untilRendered()
		expect(context.fill).toHaveBeenCalledTimes(3)
		let handle = context.fill.mock.calls[1][0]

		context.fill.mockClear()
		a.transform = Matrix.i().translate(20, 0)
		await scene.untilRendered()
		expect(context.fill).toHaveBeenCalledTimes(2)
		expect(context.fill.mock.calls[1][0]).toBe(handle)
		expect(context.clip.mock.lastCall![0].calls).toEqual([[0, 0, 31, 11]])
		context.fill.mockClear()
		a.width = 15
		await scene.untilRendered()
		expect(context.fill).toHaveBeenCalledTimes(1)
		expect(context.fill.mock.calls[0][0]).not.toBe(handle)

		context.fill.mockClear()
		outside.opacity = 0.5
		await scene.untilRendered()
		expect(context.fill).not.toHaveBeenCalled()
		renderer.partialRendering = false
		await scene.untilRendered()
		expect(context.fill).toHaveBeenCalledTimes(3)
		scene.dispose()
	})

	test('builds a native path from each subpath in drawing order', async () => {
		let {renderer, context} = createTarget()
		let scene = new PaintScene(renderer)
		let group = CurvePathGroup.fromSVGPathD('M2 3L6 7L3 8ZM11 12L14 20L18 13Z')!
		let flatten = vi.spyOn(group, 'toJSON')
		scene.root.append(new Path(group))
		await scene.untilRendered()

		expect(context.fill.mock.calls[0][0].calls).toEqual([
			[2, 3], [6, 7], [3, 8], [2, 3],
			[11, 12], [14, 20], [18, 13], [11, 12],
		])
		expect(flatten).not.toHaveBeenCalled()
		scene.dispose()
	})

	test('invalidates native paths for in-place edits and caches resources only while referenced', async () => {
		let {renderer, context} = createTarget()
		let scene = new PaintScene(renderer)
		let source = new CurvePath()
		source.moveTo(2, 2)
		source.lineTo(25, 25)
		let path = new Path(source, null)
		path.stroke = 'black'
		path.strokeDashArray = [5, 3]
		let gradient = new LinearGradient([{offset: 0, color: 'red'}])
		let a = new Rect(10, 10, gradient)
		let b = new Rect(10, 10, gradient)
		a.clipPath = new ClipPath(a.getPath())
		scene.root.append(path, a, b)
		await scene.untilRendered()
		expect(context.setLineDash).toHaveBeenCalledWith([5, 3])
		expect(context.createLinearGradient).toHaveBeenCalledTimes(1)
		let native = context.stroke.mock.calls[0][0]
		source.lineTo(44, 25)
		path.invalidateGeometry()
		a.remove()
		await scene.untilRendered()
		expect(context.stroke.mock.lastCall![0]).not.toBe(native)
		expect(context.stroke.mock.lastCall![0].calls.at(-1)).toEqual([44, 25])
		expect(context.createLinearGradient).toHaveBeenCalledTimes(1)

		gradient.x2 = 40
		await scene.untilRendered()
		expect(context.createLinearGradient).toHaveBeenCalledTimes(2)
		b.remove()
		await scene.untilRendered()
		scene.mount(a)
		await scene.untilRendered()
		expect(context.createLinearGradient).toHaveBeenCalledTimes(3)
		scene.dispose()
	})

	test('sharing fill and stroke keeps one resource until the last property is cleared', async () => {
		let {renderer, context} = createTarget()
		let scene = new PaintScene(renderer)
		let gradient = new LinearGradient([{offset: 0, color: 'red'}])
		let rect = new Rect(10, 10, gradient)
		rect.stroke = gradient
		scene.mount(rect)
		await scene.untilRendered()

		rect.fill = 'blue'
		await scene.untilRendered()
		expect(context.createLinearGradient).toHaveBeenCalledTimes(1)
		rect.stroke = null
		await scene.untilRendered()
		rect.fill = gradient
		await scene.untilRendered()
		expect(context.createLinearGradient).toHaveBeenCalledTimes(2)
		scene.dispose()
	})

	test('a failed incremental draw restores state and retries the complete view', async () => {
		let {renderer, context} = createTarget()
		let peer = new MemoryRenderer()
		let scene = new PaintScene(renderer, peer)
		let a = new Rect(10, 10)
		let b = new Rect(20, 20)
		b.transform = Matrix.i().translate(80, 0)
		scene.root.append(a, b)
		await scene.untilRendered()
		context.fillRect.mockImplementationOnce(() => {throw new Error('broken context')})
		a.fill = 'red'
		await expect(scene.untilRendered()).rejects.toThrow('broken context')
		expect(context.restore.mock.calls.length).toBe(context.save.mock.calls.length)
		context.fillRect.mockClear()
		scene.invalidateRenderer(renderer)
		await scene.untilRendered()
		expect(context.fillRect).toHaveBeenCalledTimes(2)
		expect(peer.frames.length).toBe(2)
		scene.dispose()
	})

	test('deferred minimaps hold both resolution and content until the final frame', async () => {
		let {renderer, context, host} = createTarget({simplifyDetails: true})
		let scene = new PaintScene()
		scene.transitions.manual = true
		scene.addRenderer(renderer, {deferDuringTransitions: true})
		let text = new Text('preview')
		let image = new Image('', 20, 10)
		image.placeholder = 'gray'
		scene.root.append(text, image)
		await scene.untilRendered()
		expect(context.fillRect).toHaveBeenCalledTimes(2)
		expect(context.fillText).not.toHaveBeenCalled()
		let draw = vi.spyOn(renderer, 'render')
		new Transition(text).enter(fade({duration: 100}))
		renderer.resize(100, 50, 3)
		renderer.viewport.bounds = new Box(0, 0, 80, 40)
		await scene.untilRendered()
		scene.transitions.advance(50)
		await scene.untilRendered()
		expect(draw).not.toHaveBeenCalled()
		expect(host.width).toBe(200)
		scene.transitions.finish()
		await scene.transitions.untilEnd()
		expect(host.width).toBe(300)
		expect(draw).toHaveBeenCalledTimes(1)
		scene.dispose()
	})

	test('zoom and resolution changes preserve ordinary scene bounds', async () => {
		let {renderer} = createTarget()
		let scene = new PaintScene(renderer)
		let rect = new Rect(10, 20)
		scene.mount(rect)
		await scene.untilRendered()
		let measure = vi.spyOn(rect, 'paintedBox', 'get')

		renderer.viewport.transform = Matrix.i().scale(2)
		await scene.untilRendered()
		renderer.pixelRatio = 2
		await scene.untilRendered()
		expect(measure).not.toHaveBeenCalled()

		rect.width = 30
		await scene.untilRendered()
		expect(measure).toHaveBeenCalledTimes(1)
		scene.dispose()
	})

	test('a viewport change rebuilds tapered geometry and updates damage history', async () => {
		let {renderer, context} = createTarget()
		let scene = new PaintScene(renderer)
		let line = new Line(10, 10, 50, 10, 'black')
		line.reshape = {gradientStroking: {startWidth: 4, endWidth: 8}}
		scene.mount(line)
		await scene.untilRendered()
		let first = context.fill.mock.lastCall![0]
		renderer.viewport.transform = Matrix.i().scale(2)
		await scene.untilRendered()
		expect(context.fill.mock.lastCall![0]).not.toBe(first)
		line.remove()
		await scene.untilRendered()
		expect(context.clip.mock.lastCall![0].calls[0][2]).toBeGreaterThan(75)
		scene.dispose()
	})
})
