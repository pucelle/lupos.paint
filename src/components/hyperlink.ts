import {PaintGroup} from '../core'
import type {PaintElementEvent} from '../events'


/** A link whose default click action can be prevented anywhere along its paint path. */
export class Hyperlink extends PaintGroup {

	/** Relative or absolute destination. */
	href = ''

	/** Browsing context for activation. */
	target: '_blank' | '_self' = '_blank'

	constructor() {
		super()
		this.cursor = 'pointer'
	}

	/** @internal Resolve against the originating document, including iframe hosts. */
	override $handleDefaultClick(event: PaintElementEvent) {
		let doc = event.renderer.el.ownerDocument
		if (this.disabled || !this.href.trim() || this.scene !== event.scene || !URL.canParse(this.href, doc.baseURI)) {
			return
		}

		let url = new URL(this.href, doc.baseURI)
		if (['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) {
			doc.defaultView?.open(url.href, this.target, this.target === '_blank' ? 'noopener,noreferrer' : '')
		}
	}
}
