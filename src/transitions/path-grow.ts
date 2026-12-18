import type {PerFrameTransitionOptions} from 'lupos'
import type {Path} from '../elements/path'
import {Transition} from './transition'


/** Reveal the authored path interval without resizing its layout box. */
export const pathGrow = /*#__PURE__*/ Transition.define((_el: Path, options: PerFrameTransitionOptions) => {
	return {
		...options,
		perFrame: progress => ({reveal: Math.max(0, Math.min(1, progress))}),
	}
})
