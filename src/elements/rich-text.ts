import {PaintElementType} from '../core/paint-types'
import {ObjectUtils} from 'ff-kit'
import type {TextRun} from './helpers/font-text'
import {TextBlock} from './text'


/** Styled text runs sharing a common line layout. No HTML parsing is required. */
export class RichText extends TextBlock {

	static {
		this.defineElementType(PaintElementType.RichText)
	}

	/** Inline overrides are immutable snapshots. */
	private pieces: readonly TextRun[] = []

	constructor(runs: readonly TextRun[] = []) {
		super()
		this.runs = runs
	}

	/** Replace the run list to change text or inline formatting. */
	get runs() {
		return this.pieces
	}

	set runs(value: readonly TextRun[]) {
		if (!ObjectUtils.deepEqual(this.pieces, value)) {
			this.pieces = Object.freeze(value.map(run => Object.freeze({...run})))
			this.invalidateText()
		}
	}

	/** Input shared by both measurement passes. */
	protected override get content() {
		return this.runs
	}
}
