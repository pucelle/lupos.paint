import './setup'
import {describe, expect, test, vi} from 'vitest'
import {Circle, CurvePath, CurvePathGroup, Ellipse, Image, MemoryRenderer, PaintDirty, PaintScene, Path, Rect, Shape, Text} from '../../out/index.js'


/** Open corner used to check multiple stages of path generation. */
function corner() {
	let curve = new CurvePath()
	curve.moveTo(0, 0)
	curve.lineTo(10, 0)
	curve.lineTo(10, 10)
	return curve
}


describe('Vector shapes', () => {
	test('fill and stroke belong to Shape and never trigger sibling layout', async () => {
		let a = new MemoryRenderer()
		let b = new MemoryRenderer()
		let scene = new PaintScene([a, b])
		let rect = new Rect(10, 6, 'teal')
		expect(rect).toBeInstanceOf(Shape)
		expect(rect.fill).toBe('teal')
		expect(new Text()).not.toHaveProperty('fill')
		expect(new Image()).not.toHaveProperty('fill')
		scene.mount(rect)
		await scene.untilRendered()

		let measure = vi.spyOn(rect, '$measure')
		let dashes = [2, 4]
		rect.fillOpacity = 0.5
		rect.stroke = 'red'
		rect.strokeOpacity = 0.75
		rect.strokeWidth = 4
		rect.strokeLineCap = 'round'
		rect.strokeLineJoin = 'bevel'
		rect.strokeDashArray = dashes
		rect.strokeDashOffset = 3
		rect.fillRule = 'evenodd'
		dashes[0] = 5
		expect(rect.strokeDashArray).toEqual([2, 4])
		expect(rect.dirty).toBe(PaintDirty.Style)
		await scene.untilRendered()
		expect(rect.paintedBox).toEqual({x: -2, y: -2, width: 14, height: 10})
		expect(scene.root.localBox).toEqual({x: 0, y: 0, width: 10, height: 6})
		expect(measure).not.toHaveBeenCalled()

		rect.stroke = 'red'
		rect.strokeDashArray = [2, 4]
		rect.strokeWidth = 4
		await scene.untilRendered()
		expect(a.frames).toHaveLength(2)
		expect(b.frames).toHaveLength(2)
		scene.dispose()
	})

	test('analytic bounds, rotated endpoints and lazy paths agree', async () => {
		let scene = new PaintScene()
		let circle = new Circle(3)
		let ellipse = new Ellipse(10, 5)
		let rect = new Rect(12, 4)
		let create = vi.spyOn(ellipse, 'getPath')
		circle.cx = 2
		circle.cy = 5
		ellipse.xAxisAngle = Math.PI / 2
		scene.root.append(circle, ellipse, rect)
		await scene.untilRendered()
		expect(create).not.toHaveBeenCalled()
		expect(circle.localBox).toEqual({x: -1, y: 2, width: 6, height: 6})
		expect(circle.getPath().closed).toBe(true)
		expect(ellipse.localBox).toEqual({x: -5, y: -10, width: 10, height: 20})
		let path = ellipse.getPath()
		expect(path.getBox()).toEqual(ellipse.localBox)
		ellipse.fill = 'blue'
		expect(ellipse.getPath()).toBe(path)
		ellipse.cx = 1
		expect(ellipse.dirty & PaintDirty.Geometry).toBeTruthy()
		expect(ellipse.getPath()).not.toBe(path)
		let square = rect.getPath()
		rect.rx = 2
		expect(rect.getPath()).not.toBe(square)
		expect(rect.getPath().getBox()).toEqual(rect.localBox)
		expect(rect.getPath().closed).toBe(true)

		circle.r = 0
		ellipse.ry = 0
		await scene.untilRendered()
		expect(circle.localBox).toBeNull()
		expect(ellipse.localBox).toBeNull()
		expect(ellipse.getPath().curves).toHaveLength(0)
		scene.dispose()
	})

	test('partial, smoothing and tapered strokes compose and reuse geometry per scale', async () => {
		let source = corner()
		let path = new Path(source)
		let scene = new PaintScene()
		path.stroke = 'blue'
		path.reshape = {
			partial: [0, 0.75],
			smooth: {radius: 1},
			gradientStroking: {startWidth: 2, endWidth: 1},
		}
		scene.mount(path)
		await scene.untilRendered()

		expect(path.path).toBe(source)
		expect(path.localBox?.height).toBeCloseTo(5)
		expect(path.reshapedPath?.toSVGPathD()).toContain('C')
		expect(source.endPoint.y).toBe(10)
		let outline = path.renderPath
		let scaled = path.getRenderPath(2)
		expect(outline).not.toBe(scaled)
		expect(path.getRenderPath(2)).toBe(scaled)
		expect(path.paintedBox!.height).toBeLessThan(8)
		path.stroke = 'green'
		expect(path.renderPath).toBe(outline)
		path.strokeDashArray = [1, 1]
		expect(path.renderPath).toBeInstanceOf(CurvePathGroup)
		path.reshape = null
		expect(path.renderPath).toBe(source)
		source.lineTo(20, 10)
		path.invalidateGeometry()
		await scene.untilRendered()
		expect(path.localBox?.width).toBe(20)
		scene.dispose()
	})

	test('dashed tips stop within a hundredth of a pixel and gain detail with zoom', () => {
		let source = CurvePathGroup.fromSVGPathD('M0 0L100 0')!.curvePaths[0]
		let path = new Path(source)
		let options = {gradientStroking: {startWidth: 2, endWidth: 0}}
		let dashArray = [1, 1]
		path.reshape = options
		path.strokeDashArray = dashArray

		let full = source.reshape(options, 1, {dashArray}).result as CurvePathGroup
		let normal = path.getRenderPath(1) as CurvePathGroup
		let zoomed = path.getRenderPath(4) as CurvePathGroup
		expect(normal.curvePaths.length).toBeLessThan(zoomed.curvePaths.length)
		expect(zoomed.curvePaths.length).toBeLessThan(full.curvePaths.length)
		expect(normal.getBoundingBox()!.width).toBeGreaterThan(99.99)
		expect(zoomed.getBoundingBox()!.width).toBeGreaterThan(99.9975)
		expect(full.getBoundingBox()!.width).toBeCloseTo(100, 10)
		expect(full.toSVGPathD().startsWith(zoomed.toSVGPathD())).toBe(true)
		expect(path.getRenderPath(1)).toBe(normal)

		path.path = CurvePathGroup.fromSVGPathD('M0 0L100 0L150 0')!.curvePaths[0]
		path.reshape = {gradientStroking: {...options.gradientStroking, indexRange: [0, 1]}}
		expect((path.renderPath as CurvePathGroup).curvePaths).toHaveLength(normal.curvePaths.length)
	})

	test('dashed cubic tips retain finite render bounds', () => {
		let source = CurvePathGroup.fromSVGPathD('M0 0C30 100 60 100 100 0')!.curvePaths[0]
		let path = new Path(source)
		path.reshape = {gradientStroking: {startWidth: 2, endWidth: 0}}
		path.strokeDashArray = [1, 1]

		let bounds = path.getRenderBounds(1)!
		expect(bounds.width).toBeCloseTo(101, 0)
		expect(bounds.height).toBeCloseTo(76, 0)
	})

	test('compound geometry and empty paths retain their shape identity', async () => {
		let group = CurvePathGroup.fromCurvePaths([corner(), corner()])!
		let path = new Path(group)
		let scene = new PaintScene()
		scene.mount(path)
		await scene.untilRendered()
		expect(path.renderPath).toBe(group)
		expect(path.localBox?.width).toBe(10)
		path.reshape = {partial: [0, 0.75]}
		await scene.untilRendered()
		expect(path.localBox?.height).toBeCloseTo(5)
		path.path = null
		await scene.untilRendered()
		expect(path.localBox).toBeNull()
		expect(path.renderPath).toBeNull()
		scene.dispose()
	})
})
