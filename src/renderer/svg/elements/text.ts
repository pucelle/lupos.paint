import type {TextBlock} from '../../../elements'
import {createSVG, setAttribute, trimChildren} from '../helpers/attributes'


/** Reuse measured run positions for both plain and rich text. */
export function updateText(el: SVGElement, block: TextBlock) {
	// Rich text owns a background layer behind its positioned spans.
	if (el.localName === 'g') {
		let backgrounds = el.children[0] ?? el.appendChild(createSVG(el, 'g'))
		updateBackgrounds(backgrounds, block)
		el = (el.children[1] ?? el.appendChild(createSVG(el, 'text'))) as SVGElement
	}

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
			let decoration = run.underline && run.lineThrough ? 'underline line-through'
				: run.underline ? 'underline'
				: run.lineThrough ? 'line-through'
				: null

			setAttribute(span, 'text-decoration', decoration)
			setAttribute(span, 'letter-spacing', run.letterSpacing || null)
		}
	}

	trimChildren(el, index)
}


/** Keep background rectangles aligned with the measured advances after wrapping. */
function updateBackgrounds(group: Element, block: TextBlock): void {
	let index = 0
	for (let line of block.lines) {
		for (let run of line.runs) {
			if (!run.backgroundColor) {
				continue
			}

			let rect = group.children[index++] ?? group.appendChild(createSVG(group, 'rect'))
			setAttribute(rect, 'x', run.x)
			setAttribute(rect, 'y', line.y - run.ascent)
			setAttribute(rect, 'width', run.width)
			setAttribute(rect, 'height', run.ascent + run.descent)
			setAttribute(rect, 'fill', run.backgroundColor)
		}
	}

	trimChildren(group, index)
}
