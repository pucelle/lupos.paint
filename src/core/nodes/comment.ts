import {PaintNode, PaintNodeType} from './node'


/** A structural marker for a template insertion point. It occupies no layout space. */
export class PaintComment extends PaintNode {

	/** Identify a template anchor without storing a tag on every instance. */
	override get nodeType(): PaintNodeType.Comment {
		return PaintNodeType.Comment
	}

	/** Optional diagnostic text. Changing it does not request a frame. */
	data: string

	constructor(data = '') {
		super()
		this.data = data
	}
}
