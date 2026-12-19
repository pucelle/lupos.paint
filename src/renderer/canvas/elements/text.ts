import type {TextBlock} from '../../../elements'
import {canvasFont, graphemes, MeasuredRun} from '../../../elements/helpers/font-text'


/** Plain and styled text share the same measured positions, baselines and wrapping. */
export function paintText(context: CanvasRenderingContext2D, block: TextBlock) {
	context.textAlign = 'left'
	context.textBaseline = 'alphabetic'

	for (let line of block.lines) {
		for (let run of line.runs) {
			if (run.backgroundColor) {
				context.fillStyle = run.backgroundColor
				context.fillRect(run.x, line.y - run.ascent, run.width, run.ascent + run.descent)
			}

			context.font = canvasFont(run)
			context.fillStyle = run.color ?? block.color

			if ('letterSpacing' in context) {
				context.letterSpacing = run.letterSpacing + 'px'
				context.fillText(run.text, run.x, line.y)
			}
			else {
				paintSpacedRun(context, run, line.y)
			}

			let thickness = run.fontSize / 16
			if (run.underline) {
				context.fillRect(run.x, line.y + run.fontSize * 0.1, run.width, thickness)
			}
			if (run.lineThrough) {
				context.fillRect(run.x, line.y - run.fontSize * 0.3, run.width, thickness)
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
