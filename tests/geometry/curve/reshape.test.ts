import {describe, expect, test} from 'vitest'
import {Point} from 'ff-kit'
import {CurvePath, CurvePathGroup, LineCurve} from 'lupos.paint'


const STROKE_POLYLINE = 'M1 2 L19 2 L23 19 L34 15 L41 7 L52 20 L73 12 L78 8 L94 12'


test('smoothing skips collapsed tangents without producing invalid bounds', () => {
	for (let data of ['M0 0L0 0L30 0', 'M0 0L30 0L30 0', 'M0 0L0 0L0 0', 'M0 0Q0 0 0 0L30 0']) {
		let path = CurvePathGroup.fromSVGPathD(data)!.curvePaths[0]
		let {continuous} = path.reshape({smooth: {radius: 3}})
		expect(continuous.toSVGPathD()).toBe(path.toSVGPathD())
		expect(continuous.getLength()).toBe(path.getLength())
		expect(continuous.getBox()).toEqual(path.getBox())
	}
})


describe('Variable-width stroke joins', () => {
	test('dashed Bézier tapers keep finite outlines down to the tip', () => {
		let options = {gradientStroking: {startWidth: 2, endWidth: 0}}
		let paths = [
			'M0 0Q50 40 100 0',
			'M0 0C30 100 60 100 100 0',
			'M1000 1000Q1050 1040 1100 1000',
		]

		for (let data of paths) {
			let path = CurvePathGroup.fromSVGPathD(data)!.curvePaths[0]

			for (let strokeLineCap of ['butt', 'round', 'square'] as const) {
				let dashArray = strokeLineCap === 'round' ? [2, 3, 1] : [1, 1]
				let {result} = path.reshape(options, 1, {dashArray, strokeLineCap})
				let box = (result as CurvePathGroup).getBoundingBox()!
				expect(Object.values(box).every(Number.isFinite)).toBe(true)
				expect(box.x + box.width).toBeCloseTo(path.endPoint.x, 8)
				expect(result.toJSON().every(part => Object.values(part).every(Number.isFinite))).toBe(true)
			}
		}
	})

	test('a gap-only pattern terminates at a zero-width tip', () => {
		let path = CurvePathGroup.fromSVGPathD('M0 0L100 0')!.curvePaths[0]
		let options = {gradientStroking: {startWidth: 2, endWidth: 0}}

		for (let dashArray of [[0, 1], [0, 2, 0, 1]]) {
			let {result} = path.reshape(options, 1, {dashArray})
			expect(result.toSVGPathD()).toBe('')
		}
	})

	test('empty intervals preserve later dashes and odd patterns swap roles', () => {
		let path = CurvePathGroup.fromSVGPathD('M0 0L10 0')!.curvePaths[0]
		let options = {gradientStroking: {startWidth: 1, endWidth: 1}}
		let mixed = path.reshape(options, 1, {dashArray: [0, 0, 1, 1]})
		let odd = path.reshape(options, 1, {dashArray: [0, 1, 0]})

		expectClosedOutlines(mixed.result, 5)
		expectClosedOutlines(odd.result, 5)
	})

	test('a dash spanning whole curves preserves their sampling and cached lengths', () => {
		let path = CurvePathGroup.fromSVGPathD('M0 0L10 0C200 400 200 -200 120 5L125 5')!.curvePaths[0]
		path.curves[1].lengthDivisions = 64
		let lengths = path.curves.map(curve => curve.getLength())
		let total = path.getLength()
		let gradientStroking = {startWidth: 2, endWidth: 1}

		path.reshape({gradientStroking}, 1, {dashArray: [1000, 1]})

		expect(path.curves.map(curve => curve.lengthDivisions)).toEqual([1, 64, 1])
		expect(path.curves.map(curve => curve.getLength())).toEqual(lengths)
		expect(path.getLength()).toBe(total)
	})

	test('an acute miter becomes a bevel only below the required limit', () => {
		let path = CurvePathGroup.fromSVGPathD('M0 0L30 0L0 1')!.curvePaths[0]
		let options = {gradientStroking: {startWidth: 2, endWidth: 2}}
		let limited = path.reshape(options, 1, {strokeMiterLimit: 10}).result
		let extended = path.reshape(options, 1, {strokeMiterLimit: 100}).result
		let bevel = path.reshape(options, 1, {strokeLineJoin: 'bevel'}).result

		expectClosedOutlines(limited, 1)
		expect(limited.toSVGPathD()).toBe(bevel.toSVGPathD())
		expect((limited as CurvePath).getBox()!.width).toBeLessThan(31)
		expect((extended as CurvePath).getBox()!.width).toBeGreaterThan(90)
	})

	test('bevels retain the incoming edge on both sides of a stepped path', () => {
		let path = CurvePathGroup.fromSVGPathD('M0 0L30 0L30 10L45 10')!.curvePaths[0]
		let options = {gradientStroking: {startWidth: 2, endWidth: 2}}
		let {result} = path.reshape(options, 1, {strokeLineJoin: 'bevel'})

		expectClosedOutlines(result, 1)
		expect(result.toSVGPathD()).toContain('L45 11L30 11L29 10')
	})

	test('straight Béziers keep the turning point when they double back', () => {
		let options = {gradientStroking: {startWidth: 2, endWidth: 1}}
		for (let data of ['M0 0Q100 0 0 0', 'M0 0C100 0 100 0 0 0', 'M0 0Q100 100 0 0']) {
			let path = CurvePathGroup.fromSVGPathD(data)!.curvePaths[0]
			let {result} = path.reshape(options)

			expect(path.curves[0].getCurvatureAdaptiveTs()).toEqual([0, 0.5, 1])
			expectClosedOutlines(result, 1)
			expect((result as CurvePath).getBox()!.width).toBeGreaterThanOrEqual(path.getBox()!.width)
		}
	})

	test('a diagonal cubic samples each reversal only once', () => {
		let path = CurvePathGroup.fromSVGPathD('M3 7C-72 -23 618 253 93 43')!.curvePaths[0]
		let {result} = path.reshape({gradientStroking: {startWidth: 2, endWidth: 1}})

		expect(path.curves[0].getCurvatureAdaptiveTs()).toHaveLength(4)
		expectClosedOutlines(result, 1)
	})

	test('a short dash can end before its inner edges intersect', () => {
		let path = CurvePathGroup.fromSVGPathD(STROKE_POLYLINE)!.curvePaths[0]
		let gradientStroking = {startWidth: 4, endWidth: 1.5}
		let {result} = path.reshape({gradientStroking}, 1, {
			dashArray: [1, 1],
			dashOffset: 0.25,
			strokeLineCap: 'round',
		})

		expect(result).toBeInstanceOf(CurvePathGroup)
		expectClosedOutlines(result, 24)
	})

	test('repeated Bézier control points preserve the stroke direction at both ends', () => {
		let path = CurvePathGroup.fromSVGPathD('M0 0C0 0 10 10 20 15Q30 25 30 25')!.curvePaths[0]
		let {result} = path.reshape({gradientStroking: {startWidth: 2, endWidth: 1}})

		expectClosedOutlines(result, 1)
		let start = (result as CurvePath).startPoint
		expect(start.x).toBeCloseTo(Math.SQRT1_2)
		expect(start.y).toBeCloseTo(-Math.SQRT1_2)
	})

	test('smoothing after two trims can consume the last line', () => {
		let path = CurvePathGroup.fromSVGPathD(STROKE_POLYLINE)!.curvePaths[0]
		let {continuous, result} = path.partOf(0.1, 0.9).reshape({
			partial: [0.04, 0.91],
			smooth: {radius: 2},
			gradientStroking: {startWidth: 4, endWidth: 1.5},
		})

		expect(continuous.endPoint.x).toBeCloseTo(78.896)
		expect(continuous.endPoint.y).toBeCloseTo(8.224)
		expect(result).toBeInstanceOf(CurvePath)
		expectClosedOutlines(result, 1)
	})

	test('a dashed taper skips a collapsed line even when sampling adds rounding error', () => {
		let path = CurvePathGroup.fromSVGPathD('M1 4 L15 4 L16 16 L22 28 L32 29 L44 25')!.curvePaths[0]
		let {continuous, result} = path.partOf(0.08, 0.85).reshape({
			partial: [0, 0.9],
			smooth: {radius: 2},
			gradientStroking: {startWidth: 3, endWidth: 1},
		}, 1, {dashArray: [2, 1]})

		expect(continuous.endPoint).toEqual(new Point(33.5, 28.5))
		expect(result).toBeInstanceOf(CurvePathGroup)
		expectClosedOutlines(result, 8)
	})
})


/** Checks every join, including the closing edge and Bézier control points. */
function expectClosedOutlines(result: CurvePath | CurvePathGroup, count: number) {
	let paths = result instanceof CurvePath ? [result] : result.curvePaths
	expect(paths).toHaveLength(count)

	for (let path of paths) {
		expect(path.closed).toBe(true)
		expect(path.curves.length).toBeGreaterThan(1)

		let previous = path.endPoint
		for (let curve of path.curves) {
			expect(curve.startPoint).toEqual(previous)
			expect(Object.values(curve.toJSON()).every(Number.isFinite)).toBe(true)
			previous = curve.endPoint
		}
	}
}


describe('CurvePath reshape', () => {
	test('empty and zero-length paths keep their identity when tapered', () => {
		let path = new CurvePath()
		let options = {gradientStroking: {startWidth: 2, endWidth: 1}}
		expect(path.reshape(options).result).toBe(path)

		path.moveTo(2, 3)
		path.lineTo(2, 3)
		let {continuous, result} = path.reshape(options)
		expect(continuous).toBe(path)
		expect(result).toBe(path)
	})

	test('only an open portion of a closed path can be tapered', () => {
		let path = new CurvePath()
		path.moveTo(0, 0)
		path.lineTo(10, 0)
		path.lineTo(10, 10)
		path.closePath()

		let gradientStroking = {startWidth: 2, endWidth: 1}
		expect(() => path.reshape({gradientStroking})).toThrow('closed path')
		let {continuous, result} = path.reshape({partial: [0, 0.25], gradientStroking})
		expect(continuous.closed).toBe(false)
		expect(result).toBeInstanceOf(CurvePath)
		expect(path.closed).toBe(true)
	})

	test('a single dash stays grouped and an all-zero pattern produces a solid outline', () => {
		let path = new CurvePath()
		path.moveTo(0, 0)
		path.lineTo(10, 0)

		let options = {gradientStroking: {startWidth: 2, endWidth: 1}}
		let dashed = path.reshape(options, 1, {dashArray: [20, 1]})
		let solid = path.reshape(options, 1, {dashArray: [0, 0]})
		expect(dashed.result).toBeInstanceOf(CurvePathGroup)
		expect((dashed.result as CurvePathGroup).curvePaths).toHaveLength(1)
		expect(solid.result).toBeInstanceOf(CurvePath)
		expect(dashed.result.toSVGPathD()).toBe(solid.result.toSVGPathD())
	})

	test('each stage operates on the preceding partial and smoothed path', () => {
		let path = new CurvePath()
		path.moveTo(0, 0)
		path.lineTo(10, 0)
		path.lineTo(10, 10)
		let {continuous, result} = path.reshape({
			partial: [0, 0.75],
			smooth: {radius: 1},
			gradientStroking: {startWidth: 2, endWidth: 1},
		})

		expect(continuous.endPoint.y).toBeCloseTo(5)
		expect(continuous.toSVGPathD()).toContain('C')
		expect(result).toBeInstanceOf(CurvePath)
		expect((result as CurvePath).getBox()!.height).toBeLessThan(8)
		expect(path.endPoint.y).toBe(10)
	})

	test('dashed tapers can start at zero width or lie entirely inside a gap', () => {
		let path = new CurvePath()
		path.moveTo(0, 0)
		path.lineTo(10, 0)
		let gradientStroking = {startWidth: 0, endWidth: 2}
		let dashed = path.reshape({gradientStroking}, 1, {dashArray: [1, 1]})
		expect(dashed.result.toSVGPathD()).toContain('M')
		let gap = path.reshape({gradientStroking}, 1, {dashArray: [1, 20], dashOffset: 2})
		expect(gap.result).toBeInstanceOf(CurvePathGroup)
		expect(gap.result.toSVGPathD()).toBe('')
	})

	test('Reshape CurvePath', () => {
		let path = new CurvePath()
		path.addCurve(new LineCurve(new Point(0, 0), new Point(1, 0)))
		path.addCurve(new LineCurve(new Point(1, 0), new Point(1, 1)))

		let pathClosed = path.clone()
		pathClosed.closePath()

		let reshaped1 = path.reshape({partial: [0.25, 0.75]})
		expect(reshaped1.result.toSVGPathD()).toEqual('M0.5 0L1 0L1 0.5')

		let reshaped2 = path.reshape({smooth: {radius: 0.5}})
		expect(reshaped2.result.toSVGPathD()).toEqual('M0 0L0.5 0C0.8255 0 1 0.1745 1 0.5L1 1')

		let reshaped3 = pathClosed.reshape({smooth: {radius: 0.5}})
		expect(reshaped3.result.toSVGPathD()).toEqual(
			'M0.3536 0.3536C0.1584 0.1584 0.224 0 0.5 0L0.5 0C0.776 0 1 0.224 1 0.5L1 0.5C1 0.776 0.8416 0.8416 0.6464 0.6464L0.3536 0.3536Z'
		)

		let reshaped4 = pathClosed.reshape({smooth: {radius: 1}})
		expect(reshaped4.result.toSVGPathD()).toEqual(
			'M0.5 0.5C0.224 0.224 0.224 0 0.5 0L0.5 0C0.776 0 1 0.224 1 0.5L1 0.5C1 0.776 0.776 0.776 0.5 0.5L0.5 0.5Z'
		)

		let options = {gradientStroking: {startWidth: 0.2, endWidth: 0.1}}
		let reshaped5 = path.reshape(options)
		expect(reshaped5.result.toSVGPathD()).toEqual(
			'M0 -0.1L1.0768 -0.0731L1.05 1L0.95 1L0.9269 0.0768L0 0.1L0 -0.1Z'
		)

		let reshaped6 = path.reshape(options, 1, {strokeLineCap: 'round'})
		expect(reshaped6.result.toSVGPathD()).toEqual(
			'M0 -0.1L1.0768 -0.0731L1.05 1C1.0493 1.0276 1.0269 1.05 1 1.05C0.9731 1.05 0.9507 1.0276 0.95 1L0.9269 0.0768L0 0.1C-0.0552 0.1014 -0.1 0.0566 -0.1 0C-0.1 -0.0566 -0.0552 -0.1014 0 -0.1Z'
		)

		let reshaped7 = path.reshape(options, 1, {strokeLineCap: 'square'})
		expect(reshaped7.result.toSVGPathD()).toEqual(
			'M0 -0.1L1.0768 -0.0731L1.05 1L1.0488 1.05L0.9512 1.05L0.95 1L0.9269 0.0768L0 0.1L-0.1 0.1025L-0.1 -0.1025L0 -0.1Z'
		)

		let reshaped8 = path.reshape(options, 1, {strokeLineJoin: 'miter', strokeMiterLimit: 0.5})
		expect(reshaped8.result.toSVGPathD()).toEqual(
			'M0 -0.1L1 -0.075L1.075 0L1.05 1L0.95 1L0.9269 0.0768L0 0.1L0 -0.1Z'
		)

		let reshaped9 = path.reshape(options, 1, {strokeLineJoin: 'round'})
		expect(reshaped9.result.toSVGPathD()).toEqual(
			'M0 -0.1L1 -0.075C1.0424 -0.0739 1.076 -0.0403 1.075 0L1.05 1L0.95 1L0.9269 0.0768L0 0.1L0 -0.1Z'
		)

		let reshaped10 = path.reshape(options, 1, {strokeLineJoin: 'bevel'})
		expect(reshaped10.result.toSVGPathD()).toEqual(
			reshaped8.result.toSVGPathD()
		)

		let reshaped11 = path.reshape(options, 1, {dashArray: [1]})
		expect(reshaped11.result.toSVGPathD()).toEqual(
			'M0 -0.1L0.2 -0.095L0.2 0.095L0 0.1L0 -0.1ZM0.39 -0.0902L0.58 -0.0855L0.58 0.0855L0.39 0.0903L0.39 -0.0902ZM0.751 -0.0812L0.922 -0.0769L0.922 0.0769L0.751 0.0812L0.751 -0.0812ZM1.0731 0.0759L1.0693 0.2298L0.9307 0.2298L0.9269 0.0759L1.0731 0.0759ZM1.0658 0.3683L1.0623 0.5068L0.9377 0.5068L0.9342 0.3683L1.0658 0.3683ZM1.0592 0.6315L1.0561 0.7561L0.9439 0.7561L0.9408 0.6315L1.0592 0.6315ZM1.0533 0.8683L1.0505 0.9805L0.9495 0.9805L0.9467 0.8683L1.0533 0.8683Z'
		)
	})
})
