import type {PaintElement} from '../core/nodes/element'
import {Transition, TransitionProperties} from './transition'


/** Apply custom eased frame values on the same clock as built-in effects. */
export const frameRange = /*#__PURE__*/ Transition.define((_el: PaintElement, options: TransitionProperties) => options)
