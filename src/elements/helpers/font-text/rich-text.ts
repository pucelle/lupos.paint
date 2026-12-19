import {CSSUtils, HTMLUtils, ObjectUtils} from 'ff-kit'
import type {TextRun} from './text-measurement'


/** Styles inherited from the current HTML ancestors. */
type InlineStyle = Omit<TextRun, 'text'>


/** Split normalized, balanced HTML into styled text, preserving paragraph boundaries. */
export function cutRichText(html: string, baseSize: number): TextRun[] {
	let runs: TextRun[] = []
	let stack: InlineStyle[] = []
	let style: InlineStyle = {}
	let previous: InlineStyle | undefined
	let paragraph = false
	let breakAtEnd = false

	HTMLUtils.tokenizeHTML(html, onTag, value => {
		append(HTMLUtils.decodeFromHTML(value))
		breakAtEnd = false
	})

	return runs

	/** The cleaner emits only paired elements and void breaks. */
	function onTag(name: string, attributes: string, closing: boolean): void {
		if (closing) {
			style = stack.pop()!
			return
		}

		if (name === 'br') {
			append('\n')
			breakAtEnd = true
			return
		}

		if (name === 'p') {
			if (paragraph && !breakAtEnd) {
				append('\n')
			}

			paragraph = true
			breakAtEnd = false
		}

		stack.push(style)
		style = inheritStyle(style, name, attributes, baseSize)
	}

	/** Keep adjacent equal spans together so they wrap as a single word. */
	function append(text: string): void {
		if (previous && (previous === style || ObjectUtils.deepEqual(previous, style))) {
			runs[runs.length - 1].text += text
		}
		else {
			runs.push({...style, text})
		}

		previous = style
	}
}

/** Apply semantic defaults before explicit inline declarations. */
function inheritStyle(parent: InlineStyle, name: string, attributes: string, baseSize: number): InlineStyle {
	let style = {...parent}
	switch (name) {
		case 'b':
		case 'strong':
			style.fontWeight = 'bold'
			break
		case 'i':
		case 'em':
			style.fontStyle = 'italic'
			break
		case 'code':
			style.fontFamily = 'monospace'
			break
		case 'u':
			style.underline = true
			break
		case 's':
		case 'strike':
			style.lineThrough = true
			break
	}

	// The shared cleaner serializes a single quoted style attribute.
	if (attributes) {
		let value = HTMLUtils.decodeFromHTML(attributes.slice(' style="'.length, -1))
		applyStyles(style, HTMLUtils.parseStyleValues(value), baseSize)
	}

	return style
}

/** Map the editor's CSS subset onto measured font and paint properties. */
function applyStyles(style: InlineStyle, css: Record<string, string>, baseSize: number): void {
	if (css.color) {
		style.color = css.color
	}
	
	if (css['background-color']) {
		style.backgroundColor = css['background-color']
	}

	if (css['font-family']) {
		style.fontFamily = css['font-family']
	}

	let weight = css['font-weight']?.toLowerCase()
	if (weight === 'bold' || weight === 'normal') {
		style.fontWeight = weight
	}
	else if (Number(weight) >= 1 && Number(weight) <= 1000) {
		style.fontWeight = Number(weight)
	}

	let face = css['font-style']?.toLowerCase()
	if (face === 'italic' || face === 'normal' || face === 'oblique') {
		style.fontStyle = face
	}

	let size = css['font-size'] && CSSUtils.parse(css['font-size'])
	if (size && Number.isFinite(size.value) && size.value > 0) {
		let inherited = style.fontSize ?? baseSize

		switch (size.unit.toLowerCase()) {
			case '':
			case 'px':
				style.fontSize = size.value
				break
			case 'pt':
				style.fontSize = size.value * 4 / 3
				break
			case 'em':
				style.fontSize = inherited * size.value
				break
			case '%':
				style.fontSize = inherited * size.value / 100
				break
		}
	}

	if (css['text-decoration']) {
		let lines = css['text-decoration'].toLowerCase().split(/\s+/)
		style.underline = lines.includes('underline')
		style.lineThrough = lines.includes('line-through')
	}
}
