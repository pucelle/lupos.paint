import './setup'
import {describe, expect, test} from 'vitest'
import {Point, Vector} from 'ff-kit'
import {
	CubicBezierCurve, CurvePath, CurvePathGroup, EllipseCurve, LineCurve, QuadraticBezierCurve,
} from 'lupos.paint'


/** Long single segments from the Chromium stroke benchmark. */
function examples() {
	let start = new Point(16, 16)
	let end = new Point(240, 240)
	return [
		new QuadraticBezierCurve(start, end, new Point(200, 32)),
		new CubicBezierCurve(start, end, new Point(128, 20), new Point(128, 236)),
	]
}


describe('Closest curve points', () => {
	test('accepts off-grid centerline hits independently of length sampling', () => {
		for (let curve of examples()) {
			let path = CurvePath.fromCurves([curve])!
			for (let divisions of [1, 3, 12, 31]) {
				curve.lengthDivisions = divisions
				for (let i = 0; i < 64; i++) {
					let point = curve.pointAt((i + 0.5) / 64)
					expect(curve.closestPointTo(point).distanceTo(point)).toBeLessThan(1e-8)
					expect(path.isPointInStroke(point, 4)).toBe(true)
				}
			}
		}
	})

	test('resolves normal offsets on both sides of the stroke', () => {
		for (let curve of examples()) {
			let path = CurvePath.fromCurves([curve])!
			for (let t of [0.01, 0.23, 0.5, 0.7, 0.99]) {
				let center = curve.pointAt(t)
				for (let offset of [-2.01, -1.99, 1.99, 2.01]) {
					let point = center.add(curve.normalAt(t, 1).multiplyScalarSelf(offset))
					expect(path.closestPointTo(point).distanceTo(center)).toBeLessThan(1e-7)
					expect(path.getDistance(point, false)).toBeCloseTo(Math.abs(offset), 8)
					expect(path.isPointInStroke(point, 4)).toBe(Math.abs(offset) < 2)
				}
			}
		}
	})

	test('checks endpoints and zero-length segments without extrapolating', () => {
		let a = new Point(5, 6)
		let b = new Point(9, 8)
		for (let curve of [...examples(), new LineCurve(a, b)]) {
			expect(curve.closestPointTo(new Point(-100, -100))).toEqual(curve.startPoint)
			expect(curve.closestPointTo(new Point(500, 500))).toEqual(curve.endPoint)
		}

		for (let curve of [new LineCurve(a, a), new QuadraticBezierCurve(a, a, a), new CubicBezierCurve(a, a, a, a)]) {
			expect(curve.closestPointTo(b)).toEqual(a)
		}
	})

	test('compares competing minima on loops, turns and retraced segments', () => {
		let origin = new Point(0, 0)
		let curves = [
			new CubicBezierCurve(origin, origin, new Point(120, 200), new Point(-120, 200)),
			new CubicBezierCurve(origin, new Point(1, 0), new Point(300, 8), new Point(-300, -8)),
			new QuadraticBezierCurve(origin, origin, new Point(40, 0)),
		]

		for (let curve of curves) {
			curve.lengthDivisions = 1
			let dense = curve.getPoints(4096)
			for (let query of [new Point(0, 150), new Point(-18, 47), new Point(5, 1), new Point(20, 0)]) {
				let closest = curve.closestPointTo(query)
				let sampled = Infinity
				for (let sample of dense) {
					sampled = Math.min(sampled, query.distanceTo(sample))
				}
				expect(query.distanceTo(closest)).toBeLessThanOrEqual(sampled + 1e-8)
			}
		}
	})

	test('retains a stationary minimum exactly at a subdivision boundary', () => {
		let curve = new CubicBezierCurve(
			new Point(0, 0), new Point(0, 0), new Point(120, 200), new Point(-120, 200)
		)
		let top = curve.pointAt(0.5)
		expect(curve.closestPointTo(top).distanceTo(top)).toBeLessThan(1e-9)
	})

	test('refines sampled elliptical arcs at both ends and between samples', () => {
		let curve = new EllipseCurve(new Point(-80, 0), new Point(80, 0), new Vector(80, 20), 0, 0, 1)
		for (let divisions of [4, 12, 19]) {
			curve.lengthDivisions = divisions
			for (let t of [0, 0.002, 0.17, 0.687, 0.997, 1]) {
				let point = curve.pointAt(t)
				expect(curve.closestPointTo(point).distanceTo(point)).toBeLessThan(1e-7)
			}
		}
	})

	test('supports compound strokes, the exact half-width and empty paths', () => {
		let paths = examples().map(curve => CurvePath.fromCurves([curve])!)
		let group = CurvePathGroup.fromCurvePaths(paths)!
		for (let path of paths) {
			expect(group.isPointInStroke(path.curves[0].pointAt(0.7), 0.001)).toBe(true)
		}

		let line = CurvePath.fromCurves([new LineCurve(new Point(0, 0), new Point(10, 0))])!
		expect(line.isPointInStroke(new Point(5, 2), 4)).toBe(true)
		expect(line.isPointInStroke(new Point(-2, 0), 4)).toBe(true)
		expect(line.isPointInStroke(new Point(11.5, 1.5), 4)).toBe(false)
		expect(new CurvePath().getDistance(new Point())).toBe(Infinity)
	})
})
