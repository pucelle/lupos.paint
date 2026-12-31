import type {PaintViewRenderer} from '../renderer'
import type {PaintView} from './view'


/** 
 * A renderer has at most one active control owner, here look up it.
 * Move here to broke the circular dependency.
 */
export const VIEWS = new WeakMap<PaintViewRenderer, PaintView>()
