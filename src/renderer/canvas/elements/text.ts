import type {TextBlock} from '../../../elements'
import {canvasFont, graphemes, MeasuredRun} from '../../../elements/helpers/font-text'


/** Plain and styled text share the same measured positions, baselines and wrapping. */
export function paintText(context: CanvasRenderingContext2D, block: TextBlock) {
	context.textAlign = 'left'
	context.textBaseline = 'alphabetic'

	for (let line of block.lines) {
		for (let run of line.runs) {
			context.font = canvasFont(run)
			context.fillStyle = run.color ?? block.color

			if ('letterSpacing' in context) {
				context.letterSpacing = run.letterSpacing + 'px'
				context.fillText(run.text, run.x, line.y)
			}
			else {
				paintSpacedRun(context, run, line.y)
			}
		}
	}
}


/** Retain whole grapheme clusters in browsers without native letter spacing. */
function paintSpacedRun(context: CanvasRenderingContext2D, run: MeasuredRun, y: number) {
	if (!run.letterSpacing) {
		context.fillText(run.text, run.x, y)
		return
	}

	let x = run.x
	for (let char of graphemes(run.text)) {
		context.fillText(char, x, y)
		x += context.measureText(char).width + run.letterSpacing
	}
}
