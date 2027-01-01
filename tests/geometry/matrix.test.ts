import {Matrix} from 'ff-kit'
import {test} from 'vitest'
import {TransformComponents} from 'lupos.paint'
import {expectCloseTo} from './expect-close-to'


test('decomposition preserves reflections, arbitrary skew axes and collapsed scales', () => {
	let matrices = [
		new Matrix(1, 3, 2, 4, 0, 0),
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
