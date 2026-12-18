import type {PerFrameTransitionOptions} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import {Transition} from './transition'


/** Opacity at the hidden endpoint. */
export interface FadeOptions extends PerFrameTransitionOptions {
	from?: number
}


/** Multiply the current local opacity, preserving reactive writes. */
export const fade = /*#__PURE__*/ Transition.define((_el: PaintElement, options: FadeOptions) => {
	let from = options.from ?? 0
	return {
		...options,
		perFrame: progress => ({opacity: Math.max(0, Math.min(1, from + (1 - from) * progress))}),
	}
})
