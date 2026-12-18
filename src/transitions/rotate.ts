import {Coord, Direction, Matrix} from 'ff-kit'
import {aroundOrigin} from './origin'
import type {PerFrameTransitionOptions} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import {Transition} from './transition'


/** Initial angle and local pivot. */
export interface RotateOptions extends PerFrameTransitionOptions {
	from?: number
	origin?: Direction | Readonly<Coord>
}


/** Rotate from an angle expressed in radians. */
export const rotate = /*#__PURE__*/ Transition.define((el: PaintElement, options: RotateOptions) => {
	let pivot = aroundOrigin(el, options.origin)
	let from = options.from ?? -Math.PI / 2
	
	return {
		...options,
		perFrame: progress => ({transform: pivot(Matrix.i().rotateSelf(from * (1 - progress)))}),
	}
})
