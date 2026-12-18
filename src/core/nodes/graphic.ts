import {PaintElementFlags, PaintElementType} from '../paint-types'
import type {Box} from 'ff-kit'
import {PaintElement} from './element'


/** A drawable leaf. Each renderer reads its properties directly after layout. */
export abstract class PaintGraphic<E = any> extends PaintElement<E> {

	static {
		this.defineElementType(PaintElementType.None, PaintElementFlags.Graphic)
	}

	/** Natural geometry excludes paint effects and parent placement. */
	protected abstract override measure(): Box | null

	/** Local extent for painting, including effects specific to this primitive. */
	get paintedBox(): Readonly<Box> | null {
		return this.localBox
	}
}
