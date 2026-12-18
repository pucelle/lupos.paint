import type {TextBlock} from '../../../elements'
import {createSVG, setAttribute, trimChildren} from '../helpers/attributes'


/** Reuse measured run positions for both plain and rich text. */
export function updateText(el: SVGElement, block: TextBlock) {
	setAttribute(el, 'xml:space', 'preserve')
	setAttribute(el, 'style', 'white-space:pre')

	let index = 0
	for (let line of block.lines) {
		for (let run of line.runs) {
			let span = el.children[index++] ?? el.appendChild(createSVG(el, 'tspan'))
			if (span.textContent !== run.text) {
				span.textContent = run.text
			}

			setAttribute(span, 'x', run.x)
			setAttribute(span, 'y', line.y)
			setAttribute(span, 'fill', run.color ?? block.color)
			setAttribute(span, 'font-family', run.fontFamily)
			setAttribute(span, 'font-size', run.fontSize)
			setAttribute(span, 'font-weight', run.fontWeight)
			setAttribute(span, 'font-style', run.fontStyle)
			setAttribute(span, 'letter-spacing', run.letterSpacing || null)
		}
	}

	trimChildren(el, index)
}
