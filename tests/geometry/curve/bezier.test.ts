import {Point} from 'ff-kit'
import {describe, expect, test} from 'vitest'
import {CubicBezierCurve, QuadraticBezierCurve} from '../../../src'
import {expectCloseTo} from '../expect-close-to'


describe('Bézier geometry', () => {
	test('a subcurve follows the original parameter interval', () => {
		let start = new Point(0, 0)
		let end = new Point(3, 4)
		let control = new Point(2, 6)
		let curves = [
			new QuadraticBezierCurve(start, end, control),
			new CubicBezierCurve(start, end, control, new Point(-1, 3)),
		]

		for (let curve of curves) {
			let part = curve.partOf(0.2, 0.6)
			for (let t of [0.25, 0.5, 0.75]) {
				expectCloseTo(part.pointAt(t), curve.pointAt(0.2 + 0.4 * t), 10)
			}
		}
	})

	test('X crossings use X extrema and include a tangent only once', () => {
		let curve = new QuadraticBezierCurve(new Point(), new Point(0, 2), new Point(2, 1))
		expectCloseTo(curve.calcTsByX(0.75), [0.25, 0.75], 6)
		expect(curve.calcTsByX(1)).toEqual([0.5])
	})

	test('bounds include the second cubic control and linear derivative roots', () => {
		let start = new Point()
		let end = new Point(3, 0)
		let arch = new CubicBezierCurve(start, end, new Point(1, 4), new Point(2, 4))
		let wave = new CubicBezierCurve(start, end, new Point(1, 3), new Point(2, -3))

		expect(arch.getBox().height).toBeCloseTo(3, 10)
		expect(wave.getBox().y).toBeCloseTo(-Math.sqrt(3) / 2, 10)
		expect(wave.getBox().height).toBeCloseTo(Math.sqrt(3), 10)
	})
})
