import type {PerFrameTransitionOptions} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import {Transition} from './transition'


/** Offset at the hidden endpoint. */
export interface FlyOptions extends PerFrameTransitionOptions {
	x?: number
	y?: number
}


/** Offset the placed element in parent space. */
export const fly = /*#__PURE__*/ Transition.define((_el: PaintElement, options: FlyOptions) => {
	let {x = 0, y = 0} = options
	
	return {
		...options,
		perFrame: progress => ({x: x * (1 - progress), y: y * (1 - progress)}),
	}
})
