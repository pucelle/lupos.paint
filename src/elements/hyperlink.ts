import {PaintGroupElement} from './group'
import {observe} from 'core'
import {defineElement} from '../core/base'


export class PaintHyperLinkElement extends PaintGroupElement {

	/** Hyperlink URL. */
	url: string = ''

	/** Open the page at which tab, current or a new blank tab. */
	@observe target: 'blank' | 'self' = 'blank'

	protected onCreated(): void {
		this.on('click', this.openURL, this)
	}

	protected openURL() {
		if (this.target === 'blank') {
			window.open(this.url, '_blank')
		}
		else {
			location.href = this.url
		}
	}
}

defineElement('Hyperlink', PaintHyperLinkElement)