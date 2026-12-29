import {Matrix, Point, Vector} from 'ff-kit'
import {describe, expect, test} from 'vitest'
import {ArcCurve, EllipseCurve} from '../../../src'
import {expectCloseTo} from '../expect-close-to'


describe('Circular and elliptical arcs', () => {
	test('rotated ellipses follow the unit circle for every arc and sweep combination', () => {
		let angle = Math.PI / 5
		let axes = Matrix.i().scaleSelf(4, 2).rotateSelf(angle).translateSelf(5, 7)
		let a = new Point(1, 0)
		let b = new Point(0, 1)
		for (let large of [0, 1] as const) {
			for (let clockwise of [0, 1] as const) {
				let circle = new ArcCurve(a, b, 1, large, clockwise)
				let ellipse = new EllipseCurve(
					axes.transformPoint(a), axes.transformPoint(b), new Vector(4, 2), angle, large, clockwise
				)
				let sweep = (large ? 3 : 1) * Math.PI / 2 * (clockwise ? 1 : -1)
				expect(ellipse.endAngle - ellipse.startAngle).toBeCloseTo(sweep, 10)
				for (let t of [0, 0.25, 0.5, 0.75, 1]) {
					expectCloseTo(ellipse.pointAt(t), axes.transformPoint(circle.pointAt(t)), 8)
				}
			}
		}
	})

	test('a lower semicircle crosses the same Y coordinate twice', () => {
		let arc = new ArcCurve(new Point(1, 0), new Point(-1, 0), 1, 0, 1)
		expectCloseTo(arc.calcTsByY(0.5), [1 / 6, 5 / 6], 8)
		expectCloseTo(arc.calcTsByY(1), [0.5], 8)
	})

	test('counterclockwise sweeps preserve bounds and large subarcs', () => {
		let arc = new ArcCurve(new Point(1, 0), new Point(0, 1), 1, 1, 0)
		expectCloseTo(arc.getBox(), {x: -1, y: -1, width: 2, height: 2}, 8)
		expect(arc.partOf(0.1, 0.9).largeArcFlag).toBe(1)
	})

	test('cubic approximation preserves endpoints, joins and segment midpoints', () => {
		let curves = [
			new ArcCurve(new Point(1, 0), new Point(0, 1), 1, 1, 0),
			new EllipseCurve(new Point(2, 0), new Point(0, 1), new Vector(2, 1), 0, 0, 1),
		]

		for (let curve of curves) {
			let segments = curve.toCubicBezierCurves()
			expect(segments[0].startPoint).toEqual(curve.startPoint)
			expect(segments.at(-1)?.endPoint).toEqual(curve.endPoint)

			for (let [i, segment] of segments.entries()) {
				let t = (i + 0.5) / segments.length
				expectCloseTo(segment.pointAt(0.5), curve.pointAt(t), 8)
				if (i > 0) {
					expect(segment.startPoint).toEqual(segments[i - 1].endPoint)
				}
			}
		}
	})

	test('transforming a curve agrees with transforming each sampled point', () => {
		let curves = [
			new ArcCurve(new Point(1, 0), new Point(0, 1), 1, 0, 1),
			new EllipseCurve(new Point(0, 2), new Point(-1, 0), new Vector(2, 1), Math.PI / 2, 0, 1),
		]
		let matrices = [
			Matrix.i().rotateInDegreeSelf(90),
			Matrix.i().scaleSelf(-2, 3).skewInDegreeSelf(15, 0),
		]

		for (let curve of curves) {
			for (let matrix of matrices) {
				let transformed = curve.transform(matrix)
				for (let t of [0, 0.25, 0.5, 0.75, 1]) {
					expectCloseTo(transformed.pointAt(t), matrix.transformPoint(curve.pointAt(t)), 8)
				}
			}
		}
	})
})
