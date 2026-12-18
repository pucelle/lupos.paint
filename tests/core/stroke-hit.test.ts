import './setup'
import {describe, expect, test} from 'vitest'
import {Point} from 'ff-kit'
import {CurvePath, CurvePathGroup, type StrokeHitOptions} from 'lupos.paint'


/** Query a four-unit stroke in local coordinates. */
function hit(path: CurvePath | CurvePathGroup, x: number, y: number, style: StrokeHitOptions = {}) {
	return path.isPointInStroke(new Point(x, y), 4, style)
}


/** A horizontal followed by a vertical with a clockwise turn. */
function corner() {
	return CurvePath.fromPoints([new Point(0, 0), new Point(10, 0), new Point(10, 10)])!
}


describe('Styled stroke geometry', () => {
	test('projects caps onto each endpoint tangent including square corners', () => {
		let path = corner()
		expect(hit(path, -1, 0)).toBe(false)
		expect(hit(path, -1, 0, {strokeLineCap: 'round'})).toBe(true)
		expect(hit(path, 11.8, 11.8, {strokeLineCap: 'round'})).toBe(false)
		expect(hit(path, 11.8, 11.8, {strokeLineCap: 'square'})).toBe(true)
		expect(hit(path, -2.1, 0, {strokeLineCap: 'square'})).toBe(false)

		let diagonal = CurvePath.fromPoints([new Point(0, 0), new Point(10, 10)])!
		expect(hit(diagonal, -2.7, 0, {strokeLineCap: 'square'})).toBe(true)
		expect(hit(diagonal, -2.7, 0, {strokeLineCap: 'round'})).toBe(false)
	})

	test('distinguishes bevels, round joins and clipped miters in either direction', () => {
		for (let sign of [1, -1]) {
			let path = CurvePath.fromPoints([new Point(0, 0), new Point(10, 0), new Point(10, sign * 10)])!
			expect(hit(path, 10.8, -sign * 0.8, {strokeLineJoin: 'bevel'})).toBe(true)
			expect(hit(path, 11.3, -sign * 1.3, {strokeLineJoin: 'bevel'})).toBe(false)
			expect(hit(path, 11.3, -sign * 1.3, {strokeLineJoin: 'round'})).toBe(true)
			expect(hit(path, 11.8, -sign * 1.8, {strokeLineJoin: 'round'})).toBe(false)
			expect(hit(path, 11.8, -sign * 1.8, {strokeMiterLimit: 1.5})).toBe(true)
			expect(hit(path, 11.8, -sign * 1.8, {strokeMiterLimit: 1.4})).toBe(false)
		}
	})

	test('expands the bounds for acute miters and limits the tip', () => {
		let path = CurvePath.fromPoints([new Point(0, 0), new Point(10, 0), new Point(2, 6)])!
		expect(hit(path, 15, -1.8, {strokeMiterLimit: 4})).toBe(true)
		expect(hit(path, 15, -1.8, {strokeMiterLimit: 3})).toBe(false)
		expect(hit(path, 17, -1.8, {strokeMiterLimit: 4})).toBe(false)
	})

	test('clips the round join before a short dash ends with a butt cap', () => {
		let style: StrokeHitOptions = {strokeDashArray: [11, 10], strokeLineJoin: 'round'}
		expect(hit(corner(), 10.2, 1.5, style)).toBe(false)
		expect(hit(corner(), 10.2, -1.5, style)).toBe(true)
	})

	test('uses actual curve tangents at open ends', () => {
		let quadratic = new CurvePath()
		quadratic.moveTo(0, 0)
		quadratic.quadraticBezierTo(10, 10, 10, 0)
		let cubic = new CurvePath()
		cubic.moveTo(0, 0)
		cubic.cubicBezierTo(10, 10, 0, 0, 10, 0)
		let arc = new CurvePath()
		arc.moveTo(0, 0)
		arc.arcTo(10, 10, 10, 0, 1)

		let rotated = new CurvePath()
		rotated.moveTo(0, 0)
		rotated.ellipseTo(10, 10, 10, 10, Math.PI / 3, 0, 1)

		for (let path of [quadratic, cubic, arc, rotated]) {
			expect(path.$supportsStrokeHit({})).toBe(true)
			expect(hit(path, -1, 0)).toBe(false)
			expect(hit(path, 10, 11)).toBe(false)
			expect(hit(path, 10, 11, {strokeLineCap: 'round'})).toBe(true)
			expect(hit(path, 11.8, 11.8, {strokeLineCap: 'square'})).toBe(true)
		}
	})

	test('skips duplicate vertices and treats a point as a cap', () => {
		let path = new CurvePath()
		path.moveTo(0, 0)
		path.lineTo(0, 0)
		expect(hit(path, 0, 0)).toBe(false)
		expect(hit(path, 1, 1, {strokeLineCap: 'round'})).toBe(true)
		expect(hit(path, 1.9, 1.9, {strokeLineCap: 'square'})).toBe(true)

		path.lineTo(10, 0)
		path.lineTo(10, 0)
		path.lineTo(10, 10)
		expect(hit(path, 11.8, -1.8)).toBe(true)
		expect(hit(path, 11.8, -1.8, {strokeLineJoin: 'bevel'})).toBe(false)
	})

	test('resets odd dash patterns at each move and handles signed offsets', () => {
		let group = CurvePathGroup.fromSVGPathD('M0 0 L23 0 M0 10 L23 10')!
		let style = {strokeDashArray: [5, 2, 3], strokeDashOffset: -2}
		for (let y of [0, 10]) {
			expect(hit(group, 1, y, style)).toBe(false)
			expect(hit(group, 4, y, style)).toBe(true)
			expect(hit(group, 8, y, style)).toBe(false)
			expect(hit(group, 11, y, style)).toBe(true)
			expect(hit(group, 14, y, style)).toBe(false)
		}
		style.strokeDashOffset = 2
		expect(hit(group, 4, 0, style)).toBe(false)
		style.strokeDashArray[0] = 8
		expect(hit(group, 4, 0, style)).toBe(true)
	})

	test('caps individual dashes and joins uninterrupted corners, including the seam', () => {
		let path = corner()
		expect(hit(path, 11.8, -1.8, {strokeDashArray: [10, 10]})).toBe(false)
		expect(hit(path, 11.8, -1.8, {strokeDashArray: [12, 10]})).toBe(true)
		expect(hit(path, 6, 0, {strokeDashArray: [5, 5]})).toBe(false)
		expect(hit(path, 6, 0, {strokeDashArray: [5, 5], strokeLineCap: 'round'})).toBe(true)
		path.lineTo(0, 10)
		path.closePath()
		expect(hit(path, -1.8, -1.8)).toBe(true)
		expect(hit(path, -1.8, -1.8, {strokeDashArray: [14, 2]})).toBe(true)
		expect(hit(path, -1.8, -1.8, {strokeDashArray: [5, 5]})).toBe(false)
	})

	test('rechecks eligibility and dash runs after a path changes', () => {
		let path = corner()
		let style = {strokeDashArray: [5, 5]}
		expect(path.$supportsStrokeHit(style)).toBe(true)
		expect(hit(path, 8, 10, style)).toBe(false)
		path.lineTo(0, 10)
		expect(hit(path, 8, 10, style)).toBe(true)
		path.quadraticBezierTo(-10, 0, -10, 10)
		expect(path.$supportsStrokeHit(style)).toBe(false)
		expect(path.$supportsStrokeHit({})).toBe(true)
	})
})
