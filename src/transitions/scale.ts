import {Coord, Direction, Matrix} from 'ff-kit'
import {aroundOrigin} from './origin'
import type {PerFrameTransitionOptions} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import {Transition} from './transition'


/** Initial factor and local pivot. */
export interface ScaleOptions extends PerFrameTransitionOptions {
	from?: number
	origin?: Direction | Readonly<Coord>
}


/** Scale around the placed local bounds. */
export const scale = /*#__PURE__*/ Transition.define((el: PaintElement, options: ScaleOptions) => {
	let pivot = aroundOrigin(el, options.origin)
	let from = options.from ?? 0
	
	return {
		...options,
		perFrame: progress => ({transform: pivot(Matrix.i().scaleSelf(from + (1 - from) * progress))}),
	}
})
