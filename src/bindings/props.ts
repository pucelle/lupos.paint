import {PropsBindingBase, type Props} from 'lupos'
import type {PaintElement} from '../core/nodes/element'


/** Writable public Paint inputs. */
export type PaintProps<T> = Props<T>


/** Paint bindings receive the template context before the list of explicit inputs. */
export class PaintPropsBinding<T extends PaintElement> extends PropsBindingBase<T> {

	constructor(element: T, _context: unknown, excluded?: readonly string[]) {
		super(element, element.isComponent(), excluded)
	}
}
