import {KeyReceiver, type KeyReceiverOptions} from 'ff-kit'
import type {PaintViewRenderer} from '../renderer'


/** Add paint-specific tab order and pointer focus to the shared key receiver. */
export class ViewInput extends KeyReceiver {

	/** Restore the host's original tab order on suspension. */
	private addedTabIndex = false

	/** Creates a keyboard receiver scoped to the renderer host by default. */
	constructor(renderer: PaintViewRenderer, options?: KeyReceiverOptions) {
		super(renderer.el, {...options, triggerMode: options?.triggerMode ?? 'focus'})
	}

	/** Focus without moving the containing page. */
	focus = () => {
		this.host.focus({preventScroll: true})
	}

	/** Allow a canvas or SVG host to receive keyboard input. */
	override connect() {
		super.connect()

		if (!this.host.hasAttribute('tabindex')) {
			this.host.setAttribute('tabindex', '0')
			this.addedTabIndex = true
		}

		this.host.addEventListener('pointerdown', this.focus)
	}

	/** Release only the tab order added by this receiver. */
	override disconnect() {
		super.disconnect()
		this.host.removeEventListener('pointerdown', this.focus)

		if (this.addedTabIndex) {
			this.host.removeAttribute('tabindex')
			this.addedTabIndex = false
		}
	}
}
