import {Matrix, NumberUtils} from 'ff-kit'
import type {CurvePath} from '../geometry'
import type {PerFrameTransitionOptions} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import {Transition} from './transition'


/** Follow the curve in parent coordinates and optionally turn relative to its final tangent. */
export interface PathMoveOptions extends PerFrameTransitionOptions {
	path: CurvePath
	orient?: boolean
}


/** Move relative to the authored destination at constant distance per unit of eased progress. */
export const pathMove = /*#__PURE__*/ Transition.define((_el: PaintElement, options: PathMoveOptions) => {
	let {path, orient} = options
	if (!path?.curves.length || !path.getLength()) {
		return null
	}

	let end = path.endPoint
	let angle = orient ? direction(path, 1) : 0
	
	return {
		...options,
		perFrame(progress): {x: number; y: number; transform: Matrix | undefined} {
			let u = NumberUtils.clamp(progress, 0, 1)
			let point = path.spacedPointAt(u)
			let transform = orient ? Matrix.i().rotateSelf(direction(path, u) - angle) : undefined

			return {x: point.x - end.x, y: point.y - end.y, transform}
		},
	}
})


/** Convert the arc-length fraction before querying the tangent. */
function direction(path: CurvePath, u: number): number {
	let tangent = path.tangentAt(path.mapU2T(u))
	return Math.atan2(tangent.y, tangent.x)
}
