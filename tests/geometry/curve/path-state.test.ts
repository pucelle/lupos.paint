import {Matrix, Point} from 'ff-kit'
import {describe, expect, test} from 'vitest'
import {CurvePath, CurvePathGroup, LineCurve, QuadraticBezierCurve} from 'lupos.paint'


describe('Path state', () => {
	test('keeps exact boundaries free of extra segments', () => {
		let path = CurvePathGroup.fromSVGPathD('M0 0L30 0L30 10')!.curvePaths[0]
		expect(path.partOf(0, 0.5).toSVGPathD()).toBe('M0 0L30 0')
		expect(path.partOf(0.5, 1).toSVGPathD()).toBe('M30 0L30 10')
		expect(path.partOf(0.5, 0.5).toSVGPathD()).toBe('M30 0')
		expect(path.partOf(0, 1).equals(path)).toBe(true)
	})

	test('returns stationary geometry for a collapsed interval', () => {
		let line = CurvePathGroup.fromSVGPathD('M2 3L8 9')!.curvePaths[0]
		for (let path of [line.partOf(0.5, 0.5), new CurvePath()]) {
			expect(path.closestPointTo(new Point(10, 20))).toEqual(path.pointAt(0))
			expect(path.tangentAt(0.5)).toMatchObject({x: 0, y: 0})
			expect(path.normalAt(0.5, 1)).toMatchObject({x: 0, y: 0})
			expect(path.curvatureAt(0.5)).toBe(0)
		}
	})

	test('slices at exact segment fractions even when multiplication rounds up or down', () => {
		for (let [count, cut] of [[25, 7], [22, 15]]) {
			let path = CurvePathGroup.fromSVGPathD('M0 0' + 'l1 0'.repeat(count))!.curvePaths[0]
			expect(path.partOf(0, cut / count).curves).toHaveLength(cut)
			expect(path.partOf(cut / count, 1).curves).toHaveLength(count - cut)
		}
	})

	test('preserves empty paths and isolated moves during slicing and conversion', () => {
		let empty = new CurvePath()
		let move = CurvePathGroup.fromSVGPathD('M4 5')!.curvePaths[0]
		expect(empty.getPoints(2)).toEqual([])
		expect(empty.equals(move)).toBe(false)

		for (let path of [empty, move]) {
			expect(path.partOf(0, 0.5).toSVGPathD()).toBe(path.toSVGPathD())
			expect(path.toCubicBezierCurvePath().equals(path)).toBe(true)
		}
	})

	test('serializes a subpath larger than the function argument limit', () => {
		let group = new CurvePathGroup()
		group.moveTo(0, 0)
		let segment = new LineCurve(new Point(), new Point(1, 0))
		group.curvePaths[0].addCurves(new Array(140000).fill(segment))
		expect(group.toJSON()).toHaveLength(140001)
	})

	test('fits circular and elliptical arcs and treats collapsed axes as lines', () => {
		for (let axes of ['2 2 0', '2 1 0', '1 2 90', '0 0 0', '3 0 45']) {
			let path = CurvePathGroup.fromSVGPathD('M0 0A' + axes + ' 0 1 20 0')!.curvePaths[0]
			expect(path.pointAt(1).x).toBeCloseTo(20)
			expect(path.pointAt(1).y).toBeCloseTo(0)
			expect(Number.isFinite(path.getLength())).toBe(true)
		}

		let path = CurvePathGroup.fromSVGPathD('M0 0A0 0 0 0 1 20 0A5 5 0 1 1 20 0')!.curvePaths[0]
		expect(path.toSVGPathD()).toBe('M0 0L20 0')
		expect(path.isPointInStroke(new Point(0.5, 0), 2, {strokeDashArray: [1, 1]})).toBe(true)
	})

	test('adaptive samples use global parameters and preserve cached arc points', () => {
		let path = CurvePathGroup.fromSVGPathD('M0 0A32 32 0 0 1 64 0L100 0L100 10')!.curvePaths[0]
		let arc = path.curves[0]
		arc.lengthDivisions = arc.getCurvatureAdaptiveTs().length - 1
		let cached = arc.getPoints()
		let ts = path.getCurvatureAdaptiveTs()
		let points = path.getCurvatureAdaptivePoints()
		expect(cached).toHaveLength(arc.lengthDivisions + 1)
		expect(ts).toEqual(ts.toSorted((a, b) => a - b))
		expect(ts).toHaveLength(points.length)
		for (let [i, t] of ts.entries()) {
			expect(path.pointAt(t).distanceTo(points[i])).toBeCloseTo(0, 8)
		}
	})

	test('path factories work as standalone callbacks', () => {
		let path = CurvePathGroup.fromSVGPathD('M1 2L3 4')!
		let rows = [path.toJSON(), []]

		let [simple, empty] = rows.map(CurvePath.fromCurveData)
		let [group] = rows.map(CurvePathGroup.fromCurveData)

		expect(simple).toBeInstanceOf(CurvePath)
		expect(group).toBeInstanceOf(CurvePathGroup)
		expect(empty).toBeNull()
	})

	test('appending and closing invalidate previously read length, bounds and SVG', () => {
		let path = new CurvePath()
		expect(path.getLength()).toBe(0)
		path.moveTo(1, 1)
		path.lineTo(4, 1)
		expect(path.getLength()).toBe(3)
		expect(path.getBox()?.height).toBe(0)
		expect(path.toSVGPathD()).toBe('M1 1L4 1')

		path.addCurve(new LineCurve(path.endPoint, new Point(4, 5)))
		expect(path.getLength()).toBe(7)
		expect(path.getBox()?.height).toBe(4)
		expect(path.toSVGPathD()).toBe('M1 1L4 1L4 5')

		path.closePath()
		expect(path.getLength()).toBe(12)
		expect(path.toSVGPathD()).toBe('M1 1L4 1L4 5L1 1Z')
		expect(path.clone().equals(path)).toBe(true)
		expect(path.transform(Matrix.i()).equals(path)).toBe(true)
		expect(CurvePath.fromCurveData(path.toJSON())?.equals(path)).toBe(true)
	})

	test('zero-length segments have a finite closest point', () => {
		let point = new Point(4, 5)
		let path = CurvePath.fromPoints([point, point])!
		expect(path.getDistance(new Point(1, 1))).toBe(5)
	})

	test('coordinate queries return parameters accepted by pointAt on unequal segments', () => {
		let path = CurvePath.fromPoints([new Point(0, 0), new Point(1, 0), new Point(1, 3)])!
		expect(path.pointAt(path.calcTsByX(0.5)[0]).x).toBeCloseTo(0.5)
		expect(path.pointAt(path.calcTsByY(2)[0]).y).toBeCloseTo(2)
	})

	test('multiple open subpaths retain their bounds and round-trip through JSON', () => {
		let group = CurvePathGroup.fromSVGPathD('M-2 -.5L0 0M2 2L4 1e1')!
		expect(group.startPoint).toEqual(new Point(-2, -0.5))
		expect(group.endPoint).toEqual(new Point(4, 10))
		expect(group.getBoundingBox()).toEqual({x: -2, y: -0.5, width: 6, height: 10.5})
		expect(CurvePathGroup.fromCurveData(group.toJSON())?.toSVGPathD()).toBe(group.toSVGPathD())

		let copy = group.clone()
		group.curvePaths[0].lineTo(-8, 2)
		expect(group.getBoundingBox()?.x).toBe(-8)
		expect(copy.getBoundingBox()?.x).toBe(-2)
	})

	test('SVG ellipse axes use degrees and internal geometry uses radians', () => {
		let group = CurvePathGroup.fromSVGPathD('M0 2A2 1 90 0 1 -1 0')!
		expect(group.toSVGPathD()).toBe('M0 2A2 1 90 0 1 -1 0')
		expect(CurvePathGroup.fromCurveData(group.toJSON())?.curvePaths[0].equals(group.curvePaths[0])).toBe(true)
	})

	test('smooth SVG segments reflect the previous control around the shared endpoint', () => {
		let group = CurvePathGroup.fromSVGPathD('M0 0Q1 2 3 2T5 6C7 8 8 9 10 9S13 7 14 5')!
		expect(group.toSVGPathD()).toBe('M0 0Q1 2 3 2Q5 2 5 6C7 8 8 9 10 9C12 9 13 7 14 5')
	})

	test('signed distance stays positive outside a concave fill', () => {
		let group = CurvePathGroup.fromSVGPathD('M0 0H4V4H0V3H3V1H0Z')!
		let point = new Point(1, 2)
		expect(group.isPointInside(point)).toBe(false)
		expect(group.curvePaths[0].getDistance(point)).toBeCloseTo(1)
	})

	test('fill rules combine the winding of all subpaths', () => {
		let point = new Point(2, 2)
		let same = CurvePathGroup.fromSVGPathD('M0 0H4V4H0ZM1 1H3V3H1Z')!
		let opposite = CurvePathGroup.fromSVGPathD('M0 0H4V4H0ZM1 1V3H3V1Z')!

		expect(same.isPointInside(point)).toBe(true)
		expect(same.isPointInside(point, 'evenodd')).toBe(false)
		expect(opposite.isPointInside(point)).toBe(false)
		expect(opposite.isPointInside(new Point(0.5, 1))).toBe(true)
	})
})


describe('Drawing commands and path mixing', () => {
	test('relative commands preserve the current origin for simple and compound paths', () => {
		for (let path of [new CurvePath(), new CurvePathGroup()]) {
			path.moveTo(10, 20)
			path.hLineBy(3)
			path.arcBy(3, 4, 20, 0, 1)
			path.quadraticBezierBy(3, 4, 1, 2)
			expect(path.toSVGPathD()).toBe('M10 20L13 20A20 20 0 0 1 16 24Q17 26 19 28')
		}
	})

	test('relative smooth commands reflect controls in the current subpath', () => {
		let group = CurvePathGroup.fromSVGPathD('M2 3q1 2 3 2t2 4c2 2 3 3 5 3s3 -2 4 -4')!
		expect(group.toSVGPathD()).toBe('M2 3Q3 5 5 5Q7 5 7 9C9 11 10 12 12 12C14 12 15 10 16 8')
		expect(() => CurvePathGroup.fromSVGPathD('M0 0L1')).toThrow()
	})

	test('unequal segment counts retain both endpoints, the intermediate join and the target shape', () => {
		let from = CurvePath.fromPoints([new Point(0, 0), new Point(10, 0)])!
		let to = CurvePath.fromPoints([new Point(0, 5), new Point(2, 5), new Point(2, 13)])!
		let mix = from.makeMixer(to)

		expect(mix(0).startPoint).toEqual(from.startPoint)
		expect(mix(0).curves[0].endPoint.x).toBeCloseTo(2)
		expect(mix(0.5).endPoint).toEqual(new Point(6, 6.5))
		expect(mix(1).equals(to.toCubicBezierCurvePath())).toBe(true)
	})

	test('splits both paths at their own curved joins and preserves closure', () => {
		let a = CurvePathGroup.fromSVGPathD('M1 2C2 8 4 5 9 7Z')!.curvePaths[0]
		let b = CurvePathGroup.fromSVGPathD('M3 4L5 6Q10 12 15 3Z')!.curvePaths[0]
		let mix = a.makeMixer(b)

		for (let [rate, original] of [a, b].entries()) {
			let mixed = mix(rate)
			expect(mixed.closed).toBe(true)
			expect(mixed.startPoint).toEqual(original.startPoint)
			expect(mixed.endPoint).toEqual(original.endPoint)
			for (let point of original.getPoints(12)) {
				expect(mixed.getDistance(point, false)).toBeCloseTo(0, 5)
			}
		}
	})

	test('stationary and repeated segments yield finite cubic pieces', () => {
		let point = new Point(1, 2)
		let from = CurvePath.fromPoints([point, point])!
		let to = CurvePath.fromPoints([point, point, new Point(3, 2), new Point(5, 2)])!
		let mix = from.makeMixer(to)

		expect(mix(0.5).curves[0].endPoint).toEqual(new Point(2, 2))
		expect(mix(0.5).endPoint).toEqual(new Point(3, 2))
	})
})

test('zero-length segments and move-only paths resolve to their start', () => {
	let point = new Point(4, 5)
	let path = CurvePath.fromPoints([point, point])!
	let move = new CurvePath()
	expect(move.pointAtLength(0)).toEqual(new Point())
	move.moveTo(4, 5)

	for (let curve of [path, path.curves[0], move]) {
		expect(curve.tAtLength(0)).toBe(0)
		expect(curve.pointAtLength(0)).toEqual(point)
	}

	expect(path.mapLocalU2Global(0, 0)).toBe(0)
})

test('zero-length curves and empty paths map to their start', () => {
	let origin = new Point()
	let path = CurvePath.fromPoints([origin, origin])!
	let bezier = new QuadraticBezierCurve(origin, origin, origin)
	let move = new CurvePath()

	for (let curve of [path, bezier, move]) {
		expect(curve.mapU2T(0.5)).toBe(0)
		expect(curve.mapT2U(0.5)).toBe(0)
		expect(curve.spacedPointAt(0.5)).toEqual(origin)
	}

	move.moveTo(4, 5)
	expect(move.pointAt(0.5)).toEqual(new Point(4, 5))
	expect(move.spacedPointAt(0.5)).toEqual(new Point(4, 5))
	expect(move.mapLocalT2Global(0, 0)).toBe(0)
	expect(move.mapGlobalU2Local(0.5)).toEqual({i: 0, u: 0})
})
