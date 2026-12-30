import {PaintElementType} from '../core/paint-types'
import {HTMLUtils} from 'ff-kit'
import type {TextRun} from './helpers/font-text'
import {cutRichText} from './helpers/font-text/rich-text'
import {TextBlock} from './text'


/** HTML content sharing the same measurement and wrapping as plain text. */
export class RichText extends TextBlock {

	static {
		this.defineElementType(PaintElementType.RichText)
	}

	/** Original input, independent of editor normalization. */
	private source: string

	/** Clean once per edit and share resolved runs across layout passes. */
	private cleaned: string | null = null
	private pieces: TextRun[] = []
	private baseSize = NaN

	constructor(html = '') {
		super()
		this.source = html
	}

	/** Authored HTML, before filtering and conversion into styled text. */
	get html(): string {
		return this.source
	}

	set html(value: string) {
		if (value !== this.source) {
			this.source = value
			this.cleaned = null
			this.invalidateText()
		}
	}

	/** Resolve relative sizes again when the block's font size changes. */
	protected override get content(): TextRun[] {
		if (this.cleaned === null || this.baseSize !== this.fontSize) {
			this.cleaned ??= HTMLUtils.cleanUnsafeHTML(this.source, {
				wrapParagraphs: true,
				whiteSpaces: true,
				emptyParagraphs: true,
			})

			this.pieces = cutRichText(this.cleaned, this.fontSize)
			this.baseSize = this.fontSize
		}

		return this.pieces
	}
}
