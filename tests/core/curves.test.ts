import './setup'
import {Point} from 'ff-kit'
import {describe, expect, test, vi} from 'vitest'
import {
	Arc, ArcCurve, CubicBezier, CubicBezierCurve, CurvePath, EllipseCurve, EllipticalArc,
	Line, LineCurve, MemoryRenderer, PaintDirty, PaintScene, Path, Polygon, Polyline,
	QuadraticBezier, QuadraticBezierCurve,
} from '../../out/index.js'


describe('Curve elements', () => {
	test('only complete, unmodified built-in lines can render directly from endpoints', () => {
		class CustomLine extends Line {}

		let line = new Line(0, 0, 10, 10)
		let key = {}
		expect(Line.canDrawEndpoints(line)).toBe(true)
		expect(Line.canDrawEndpoints(new CustomLine())).toBe(false)
		expect(Line.canDrawEndpoints(new CubicBezier())).toBe(false)

		line.$setTransitionFrame(key, {reveal: 0.5})
		expect(Line.canDrawEndpoints(line)).toBe(false)
		line.$setTransitionFrame(key, null)
		expect(Line.canDrawEndpoints(line)).toBe(true)

		line.reshape = {partial: [0, 0.5]}
		expect(Line.canDrawEndpoints(line)).toBe(false)
		line.reshape = null
		expect(Line.canDrawEndpoints(line)).toBe(true)

		line.path.lineTo(100, 100)
		expect(Line.canDrawEndpoints(line)).toBe(false)
		line.x1 = 4
		expect(Line.canDrawEndpoints(line)).toBe(true)
	})

	test('Bézier measurements reuse exact extrema until a path is materialized or shaped', () => {
		for (let segment of [
			new QuadraticBezier(5, 2, -7, 9, 3, -15),
			new QuadraticBezier(2, 2, 2, 2, 2, 2),
			new CubicBezier(1, 2, 1, 2, 22, 10, -20, -7),
			new CubicBezier(1, 2, 4, 5, 2, 3, 3, 4.000001),
		]) {
			let generate = vi.spyOn(segment as any, 'createSource')
			let box = segment.measuredBox
			expect(generate).not.toHaveBeenCalled()
			expect(box).toEqual(segment.path.getBox())
			segment.path.lineTo(300, 4)
			segment.invalidateGeometry()
			expect(segment.measuredBox?.right).toBe(300)
		}

		let curve = new QuadraticBezier(0, 0, 10, 0, 5, 8)
		curve.reshape = {partial: [0, 0.5]}
		expect(curve.measuredBox?.right).toBeCloseTo(5)
	})

	test('measure straight primitives lazily and keep shaped bounds consistent with the actual path', () => {
		let points = [{x: 4, y: -3}, {x: -5, y: 8}, {x: 6, y: 1}]
		for (let shape of [new Line(4, -3, -5, 8), new Line(2, 3, 2, 3), new Polyline(points), new Polygon(points)]) {
			let getPath = vi.spyOn(shape, 'getPath')
			let box = shape.measuredBox
			expect(getPath).not.toHaveBeenCalled()
			expect(box).toEqual(shape.path.getBox())
		}
		let line = new Line(0, 0, 12, 0)
		line.reshape = {partial: [0.25, 0.75]}
		expect(line.measuredBox).toEqual({x: 3, y: 0, width: 6, height: 0})
		expect(new Polyline([]).measuredBox).toBeNull()
		expect(new Polygon(points.slice(0, 2)).measuredBox).toBeNull()
	})

	test('each element supplies a source to Path and can be constructed without attributes', () => {
		let curves = [
			new Line(),
			new Polyline(),
			new Polygon(),
			new Arc(),
			new EllipticalArc(),
			new QuadraticBezier(),
			new CubicBezier(),
		]

		for (let curve of curves) {
			expect(curve).toBeInstanceOf(Path)
			expect(curve.path).toBeInstanceOf(CurvePath)
			expect(curve.getPath()).toBe(curve.path)
			expect(curve.renderPath).toBe(curve.path)
			expect(curve.fill).toBe(curve instanceof Polygon ? 'black' : null)
			expect(curve.stroke).toBe(curve instanceof Polygon ? null : 'black')
		}
	})

	test('clear generated geometry once until a path or measurement is read', async () => {
		let line = new Line(0, 0, 10, 1)
		let scene = new PaintScene()
		scene.mount(line)
		await scene.untilRendered()

		let reset = vi.spyOn(line, 'invalidateGeometry')
		line.x1 = 1
		line.y1 = 2
		expect(reset).toHaveBeenCalledOnce()
		let path = line.path
		line.x2 = 15
		expect(line.measuredBox?.width).toBe(14)
		line.x2 = 19
		expect(line.measuredBox?.width).toBe(18)
		expect(line.path).not.toBe(path)
		await scene.untilRendered()
		expect(line.localBox).toEqual(line.path.getBox())
		scene.dispose()
	})

	test('setEndpoints invalidates once and preserves the original curve and controls', () => {
		let curve = new QuadraticBezier(0, 0, 8, 6, 2, 3)
		let first = curve.path
		let reset = vi.spyOn(curve, 'invalidateGeometry')
		curve.setEndpoints(1, 4, 10, 7)
		let second = curve.path
		curve.setEndpoints(1, 4, 10, 7)
		expect(curve.path).toBe(second)
		expect(reset).toHaveBeenCalledOnce()
		expect(first.toSVGPathD()).toBe('M0 0Q2 3 8 6')
		expect(second.toSVGPathD()).toBe('M1 4Q2 3 10 7')

		let line = new Line()
		line.reshape = {partial: [0.25, 0.75]}
		line.setEndpoints(0, 0, 20, 0)
		expect(line.measuredBox?.width).toBe(10)
		line.x2 = 40
		expect(line.measuredBox?.width).toBe(20)
	})

	test('line edits are batched for both renderers and identical inputs leave the scene clean', async () => {
		let a = new MemoryRenderer()
		let b = new MemoryRenderer()
		let scene = new PaintScene([a, b])
		let line = new Line(1, 2, 5, 10, 'blue')
		let source = line.path
		expect(source.curves[0]).toBeInstanceOf(LineCurve)
		expect(line.stroke).toBe('blue')
		scene.mount(line)
		await scene.untilRendered()
		expect(line.localBox).toEqual({x: 1, y: 2, width: 4, height: 8})

		let measure = vi.spyOn(line, '$measure')
		line.x1 = 1
		line.y2 = 10
		expect(line.dirty).toBe(PaintDirty.None)
		line.stroke = 'orange'
		expect(line.dirty).toBe(PaintDirty.Style)
		await scene.untilRendered()
		expect(line.path).toBe(source)
		expect(measure).not.toHaveBeenCalled()

		line.x1 = -2
		line.y1 = 3
		line.x2 = 6
		line.y2 = 7
		expect(line.dirty & PaintDirty.Geometry).toBeTruthy()
		await scene.untilRendered()
		expect(measure).toHaveBeenCalledTimes(1)
		expect(line.path).not.toBe(source)
		expect(line.path.toSVGPathD()).toBe('M-2 3L6 7')
		expect(scene.root.localBox).toEqual({x: -2, y: 3, width: 8, height: 4})
		expect(a.items[0]).toBe(line)
		expect(b.items[0]).toBe(line)
		expect(a.frames).toHaveLength(3)
		expect(b.frames).toHaveLength(3)
		scene.dispose()
	})

	test('polylines snapshot mutable coordinates and compare vertices by value', async () => {
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let vertices = [new Point(0, 0), new Point(4, 0), new Point(4, 3)]
		let chain = new Polyline(vertices)
		scene.mount(chain)
		await scene.untilRendered()

		let source = chain.path
		expect(source.closed).toBe(false)
		expect(source.getLength()).toBe(7)
		vertices[1].x = 7
		expect(chain.points[1].x).toBe(4)
		expect(Object.isFrozen(chain.points)).toBe(true)
		expect(Object.isFrozen(chain.points[1])).toBe(true)
		chain.points = [{x: 0, y: 0}, {x: 4, y: 0}, {x: 4, y: 3}]
		await scene.untilRendered()
		expect(chain.path).toBe(source)
		expect(renderer.frames).toHaveLength(1)

		chain.points = vertices
		await scene.untilRendered()
		expect(chain.localBox?.width).toBe(7)
		expect(chain.path).not.toBe(source)
		chain.points = [vertices[0]]
		await scene.untilRendered()
		expect(chain.localBox).toBeNull()
		expect(chain.path.curves).toHaveLength(0)
		scene.dispose()
	})

	test('polygons close once and require three vertices', () => {
		let points = [{x: 0, y: 0}, {x: 4, y: 0}, {x: 4, y: 3}]
		let shape = new Polygon(points, 'teal')
		expect(shape.fill).toBe('teal')
		expect(shape.path.closed).toBe(true)
		expect(shape.path.getLength()).toBe(12)
		expect(shape.path.curves).toHaveLength(3)
		shape.points = [...points, points[0]]
		expect(shape.path.curves).toHaveLength(3)
		shape.points = points.slice(1)
		expect(shape.path.getBox()).toBeNull()
	})

	test('circular arcs honor both flags and expand undersized radii to span the chord', () => {
		let arc = new Arc(5, 0, 0, 5, 5, 0, 1)
		let source = arc.path
		expect(source.curves[0]).toBeInstanceOf(ArcCurve)
		expect(source.getLength()).toBeCloseTo(5 * Math.PI / 2)
		arc.largeArcFlag = 1
		expect(arc.path.getLength()).toBeCloseTo(15 * Math.PI / 2)
		arc.clockwiseFlag = 0
		expect(arc.path.curves[0]).toMatchObject({clockwiseFlag: 0, largeArcFlag: 1})

		arc.r = 1
		expect(arc.r).toBe(1)
		expect(arc.path.getLength()).toBeCloseTo(Math.PI * Math.hypot(5, 5) / 2)
		expect(arc.path.pointAt(1).y).toBeCloseTo(5)
		arc.r = 0
		expect(arc.path.curves[0]).toBeInstanceOf(LineCurve)
		arc.x2 = 5
		arc.y2 = 0
		arc.r = 4
		expect(arc.path.getBox()).toBeNull()
	})

	test('elliptical arcs fit both rotated axes together and preserve the requested endpoints', () => {
		let arc = new EllipticalArc(0, 0, 0, 12, 2, 1, Math.PI / 2, 0, 1)
		let source = arc.path
		expect(source.curves[0]).toBeInstanceOf(EllipseCurve)
		expect(source.curves[0]).toMatchObject({radius: {x: 6, y: 3}, xAxisAngle: Math.PI / 2})
		expect(source.getBox()?.width).toBeCloseTo(3)
		expect(source.pointAt(1).x).toBeCloseTo(0)
		expect(source.pointAt(1).y).toBeCloseTo(12)
		expect([arc.rx, arc.ry]).toEqual([2, 1])

		arc.xAxisAngle = 0
		expect(arc.path.getBox()?.width).toBeCloseTo(12)
		arc.rx = 3
		arc.ry = 6
		expect(arc.path.getBox()?.width).toBeCloseTo(3)
		arc.ry = 0
		expect(arc.path.curves[0]).toBeInstanceOf(LineCurve)
	})

	test('Bézier endpoints, controls and interior extrema are independent', () => {
		let quadratic = new QuadraticBezier(0, 0, 10, 0, 5, 10)
		let cubic = new CubicBezier(0, 0, 10, 0, 0, 8, 10, 8)
		expect(quadratic.path.curves[0]).toBeInstanceOf(QuadraticBezierCurve)
		expect(cubic.path.curves[0]).toBeInstanceOf(CubicBezierCurve)
		expect(quadratic.path.getBox()?.height).toBeCloseTo(5)
		expect(cubic.path.getBox()?.height).toBeCloseTo(6)
		quadratic.cx = 3
		quadratic.cy = 6
		cubic.cx1 = 1
		cubic.cy1 = 2
		cubic.cx2 = 3
		cubic.cy2 = 4
		expect(quadratic.path.toSVGPathD()).toBe('M0 0Q3 6 10 0')
		expect(cubic.path.toSVGPathD()).toBe('M0 0C1 2 3 4 10 0')
	})

	test('reshape changes reuse the original vertices and geometry edits refresh all scales', () => {
		let chain = new Polyline([{x: 0, y: 0}, {x: 10, y: 0}, {x: 10, y: 10}])
		let source = chain.path
		chain.reshape = {
			partial: [0, 0.75],
			smooth: {radius: 1},
			gradientStroking: {startWidth: 3, endWidth: 1},
		}
		let shaped = chain.reshapedPath
		let outline = chain.getRenderPath(2)
		expect(chain.path).toBe(source)
		expect(shaped?.toSVGPathD()).toContain('C')
		expect(chain.renderPath).not.toBe(outline)
		expect(chain.getRenderPath(2)).toBe(outline)
		chain.strokeLineCap = 'round'
		expect(chain.reshapedPath).toBe(shaped)
		expect(chain.getRenderPath(2)).not.toBe(outline)

		let rounded = chain.getRenderPath(2)
		chain.points = [{x: 0, y: 0}, {x: 20, y: 0}, {x: 20, y: 20}]
		expect(chain.reshapedPath).not.toBe(shaped)
		expect(chain.getRenderPath(2)).not.toBe(rounded)
		expect(chain.path.getLength()).toBe(40)
		expect(source.getLength()).toBe(20)
		chain.reshape = null
		expect(chain.renderPath).toBe(chain.path)
	})
})
