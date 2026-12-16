import {TransformComponentData} from './types'
import {MathUtils, Matrix} from 'ff-kit'


/** 
 * Provides simpler way of manipulation transform by applying each transform
 * properties independently.
 */
export namespace TransformComponents {

	/** Make a 2d matrix from transform component properties. */
	export function toMatrix(data: TransformComponentData): Matrix {

		// Based on top-left coordinate system.
		let {origin, translate, scale, rotate, skewAxis, skew} = data
		let m = Matrix.i()

		// Changes coordinate system to origin based.
		if (origin) {
			m.translateSelf(-origin[0], -origin[1])
		}

		// Skew based on an axis.
		if (skew) {
			if (skewAxis) {
				m.rotateInDegreeSelf(skewAxis)
			}

			m.skewInDegreeSelf(0, skew)

			if (skewAxis) {
				m.rotateInDegreeSelf(-skewAxis)
			}
		}

		// Scaling.
		if (scale) {
			m.scaleSelf(...scale)
		}

		// Rotation.
		if (rotate) {
			m.rotateInDegreeSelf(rotate)
		}

		// Apply translate.
		if (translate) {
			m.translateSelf(...translate)
		}

		// Restore from origin to world coordinate system.
		// Note the difference with After Effects:
		// After Effects `anchorPoint` has no need to be restored,
		// but for it's should-be-restored part will be added to `position`,
		if (origin) {
			m.translateSelf(origin[0], origin[1])
		}

		return m
	}


	/** Recover an equivalent transform using the Y skew axis and a nonnegative Y scale. */
	export function fromMatrix(matrix: Matrix, origin?: [number, number]): TransformComponentData {
		let {a, b, c, d, e, f} = matrix

		if (origin) {
			let [x, y] = origin
			e += (a - 1) * x + c * y
			f += b * x + (d - 1) * y
		}

		// The second column fixes the rotation. If it vanishes, use the first instead.
		let sy = Math.hypot(c, d)
		let angle = sy ? Math.atan2(-c, d) : Math.atan2(b, a)
		let sx = sy ? matrix.getDeterminant() / sy : Math.hypot(a, b)
		let skew = sy ? (a * c + b * d) / (sy * sy) : 0

		return {
			origin,
			translate: [e, f],
			scale: [sx, sy],
			rotate: MathUtils.radiansToDegree(angle),
			skew: MathUtils.radiansToDegree(Math.atan(skew)),
			skewAxis: 0,
		}
	}
}
