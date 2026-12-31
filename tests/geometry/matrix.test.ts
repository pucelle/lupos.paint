import {Matrix, Point} from 'ff-kit'
import {describe, expect, test} from 'vitest'
import {Matrix2, TransformComponents} from 'lupos.paint'
import {expectCloseTo} from './expect-close-to'


describe('Matrix operations', () => {
	test('asymmetric matrices preserve row order across operations', () => {
		let a = new Matrix2(1, 2, 3, 4)
		let b = new Matrix2(5, 6, 7, 8)

		expect(a.flatten()).toEqual([1, 3, 2, 4])
		expect(a.transpose().flatten()).toEqual([1, 2, 3, 4])
		expect(a.add(b).sub(b)).toEqual(a)
		expect(a.multiply(b).flatten()).toEqual([19, 43, 22, 50])
		expectCloseTo(a.inverse().transferPoint(a.transferPoint(new Point(5, 7))), {x: 5, y: 7}, 10)
	})

	test('decomposition preserves reflections, arbitrary skew axes and collapsed scales', () => {
		let matrices = [
			Matrix.i().scaleSelf(2, 0).rotateInDegreeSelf(45),
			Matrix.i().scaleSelf(0, 0),
			Matrix.i().scaleSelf(-2, 3).rotateInDegreeSelf(130),
			TransformComponents.toMatrix({skewAxis: 35, skew: 20, scale: [2, 5], translate: [4, -8]}),
		]

		for (let matrix of matrices) {
			let data = TransformComponents.fromMatrix(matrix, [3, 2])
			expectCloseTo(TransformComponents.toMatrix(data), matrix, 10)
		}
	})
})
