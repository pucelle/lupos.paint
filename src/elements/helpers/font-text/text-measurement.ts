import {PairKeysMap, SetMap} from 'ff-kit'
import {graphemes, TextFont, TextMeasurer} from './font-measurement'


/** A run inherits unspecified properties from the containing text block. */
export interface TextRun extends Partial<TextFont>, InlinePaint {

	/** Plain text, including any explicit newlines. */
	text: string
}


/** Inline paint overrides shared by authored and measured text. */
interface InlinePaint {

	/** Background behind the run. */
	backgroundColor?: string

	/** Draw a line below the baseline. */
	underline?: boolean

	/** Draw a line through the glyphs. */
	lineThrough?: boolean

	/** Optional override of the block's color. */
	color?: string
}


/** Horizontal placement inside the available line width. */
export type TextAlign = 'left' | 'center' | 'right'


/** Inputs shared by plain and rich text layout. */
export interface TextLayoutOptions extends TextFont {

	/** Width at which to wrap. */
	width: number

	/** Vertical limit, including line height. */
	height: number

	/** Maximum number of complete lines. */
	maxLines: number

	/** Show a trailing ellipsis when content is clipped. */
	ellipsis: boolean

	/** Collapse empty content instead of preserving one line. */
	collapsible: boolean

	/** Horizontal alignment. */
	textAlign: TextAlign

	/** Font provider for this block. */
	measurer: TextMeasurer
}


/** A renderer draws each run at its local x and the containing line's baseline. */
export interface MeasuredRun extends TextFont, InlinePaint {

	/** Text visible in this segment. */
	text: string


	/** Position relative to the block origin. */
	x: number

	/** Horizontal advance including internal letter spacing. */
	width: number

	/** Distance above the baseline including leading. */
	ascent: number

	/** Distance below the baseline including leading. */
	descent: number
}


/** A complete line in block-local coordinates. */
interface TextLine {

	/** Text after wrapping and ellipsis. */
	text: string

	/** First run's horizontal origin. */
	x: number

	/** Alphabetic baseline. */
	y: number

	/** Occupied width excluding alignment. */
	width: number

	/** Maximum ascent and descent across the line. */
	height: number

	/** Segments with resolved metrics and inline styles. */
	runs: MeasuredRun[]
}


/** Represents the dimensions shared by occurrences of a token with different positions or paint. */
type TokenMetrics = Pick<MeasuredRun, 'width' | 'ascent' | 'descent'>


/** The minimum length at which a single text run uses the token cache. */
const MIN_CACHE_LENGTH = 12


/** Shared line breaking, measurement and baseline alignment for plain and styled text. */
export class TextMeasurement {

	/** Current block constraints. */
	private options: TextLayoutOptions

	/** Whether the text has one authored run, even if it wraps onto multiple lines. */
	private readonly singleRun: boolean

	/** Effective constraints can be tighter than the authored dimensions. */
	private widthLimit: number
	private heightLimit: number

	/** Maximum retained lines, relaxed for an intrinsic width query. */
	private lineLimit: number

	/** Pending line, committed when full or at an explicit break. */
	private line: MeasuredRun[] = []

	/** Advance of the pending line. */
	private width = 0

	/** Vertical space occupied by committed lines. */
	height = 0

	/** Completed lines in order. */
	readonly lines: TextLine[] = []

	/** Whether any content fell outside the constraints. */
	truncated = false

	constructor(
		options: TextLayoutOptions,
		runs: readonly TextRun[],
		width = options.width,
		height = options.height,
		maxLines = options.maxLines
	) {
		this.lineLimit = maxLines
		this.options = options
		this.singleRun = runs.length === 1
		this.widthLimit = Math.max(0, width)
		this.heightLimit = Math.max(0, height)
		this.layout(runs)

		if (this.truncated && options.ellipsis && this.lines.length) {
			this.ellipsize(this.lines.at(-1)!)
		}

		this.align()
	}

	/** Widest single character under the same fallback wrapping rules as the line breaker. */
	getMinWidth(): number {
		let seen = new SetMap<string, string>()
		let width = 0

		for (let line of this.lines) {
			for (let run of line.runs) {
				if (run.text.length === 1) {
					width = Math.max(width, run.width)
					continue
				}

				let key = this.singleRun ? '' : fontKey(run)
				if (seen.has(key, run.text)) {
					continue
				}

				// Cache whole tokens as well so repeated words can skip grapheme segmentation.
				for (let char of graphemes(run.text)) {
					if (!seen.has(key, char)) {
						let advance = char === run.text ? run.width : this.options.measurer(char, run).width
						width = Math.max(width, advance)
						seen.add(key, char)
					}
				}

				seen.add(key, run.text)
			}
		}

		return width
	}

	/** Wrap whole words first, retaining explicit line breaks across run boundaries. */
	private layout(runs: readonly TextRun[]) {
		let fonts = this.singleRun ? undefined : new PairKeysMap<string, string, TokenMetrics>()
		let hasText = false

		for (let run of runs) {
			let font = this.resolveFont(run)
			let tokens: Map<string, TokenMetrics> | undefined

			if (fonts) {
				let key = fontKey(font)
				tokens = fonts.getOf(key)

				if (!tokens) {
					tokens = new Map()
					fonts.setSecond(key, tokens)
				}
			}
			else if (run.text.length >= MIN_CACHE_LENGTH) {
				tokens = new Map()
			}

			for (let match of run.text.matchAll(/\r\n|[\r\n]|[^\S\r\n]+|[^\s]+/gu)) {
				hasText = true
				let token = match[0]
				if (/^[\r\n]/.test(token)) {
					this.commit()
				}
				else {
					this.wrap(token, font, tokens)
				}

				if (this.truncated) {
					return
				}
			}
		}

		if (hasText || !this.options.collapsible) {
			this.commit()
		}
	}

	/** Resolve the run once, keeping layout state out of renderer-facing data. */
	private resolveFont(run: TextRun): TextFont & InlinePaint {
		let defaults = this.options
		return {
			fontFamily: run.fontFamily ?? defaults.fontFamily,
			fontSize: run.fontSize ?? defaults.fontSize,
			fontWeight: run.fontWeight ?? defaults.fontWeight,
			fontStyle: run.fontStyle ?? defaults.fontStyle,
			lineHeight: run.lineHeight ?? defaults.lineHeight,
			letterSpacing: run.letterSpacing ?? defaults.letterSpacing,
			color: run.color,
			backgroundColor: run.backgroundColor,
			underline: run.underline,
			lineThrough: run.lineThrough,
		}
	}

	/** Avoid splitting words unless one exceeds the whole available width. */
	private wrap(token: string, font: TextFont & InlinePaint, tokens?: Map<string, TokenMetrics>) {
		let block = this.measure(token, font, tokens)
		let limit = this.widthLimit

		if (this.line.length && this.width + font.letterSpacing + block.width > limit) {
			if (/^\s+$/.test(token)) {
				return
			}

			this.trim()
			this.commit()
			if (this.truncated) {
				return
			}
		}

		if (limit === 0 && block.width > 0) {
			this.truncated = true
			return
		}

		if (block.width <= limit) {
			this.append(block)
		}
		else {
			for (let char of graphemes(token)) {
				let part = this.measure(char, font, tokens)

				if (this.line.length && this.width + font.letterSpacing + part.width > limit) {
					this.commit()
				}

				if (this.truncated) {
					return
				}

				this.append(part)
			}
		}
	}

	/** Measures a run, reusing token dimensions when wrapping text. */
	private measure(text: string, font: TextFont & InlinePaint, tokens?: Map<string, TokenMetrics>): MeasuredRun {
		let cached = tokens?.get(text)
		if (cached) {
			let {width, ascent, descent} = cached
			return {...font, text, x: 0, width, ascent, descent}
		}

		let metrics = this.options.measurer(text, font)
		let ascent = metrics.ascent ?? font.fontSize * 0.8
		let descent = metrics.descent ?? font.fontSize * 0.2
		let leading = (font.fontSize * font.lineHeight - ascent - descent) / 2
		let gaps = font.letterSpacing && text.length > 1 ? graphemes(text).length - 1 : 0

		let run = {
			...font,
			text,
			x: 0,
			width: metrics.width + font.letterSpacing * gaps,
			ascent: ascent + leading,
			descent: descent + leading,
		}
		tokens?.set(text, run)
		
		return run
	}

	/** Position the run after the preceding advance. */
	private append(block: MeasuredRun) {
		block.x = this.line.length ? this.width + block.letterSpacing : 0
		this.width = block.x + block.width
		this.line.push(block)
	}

	/** Drop trailing spaces at a soft wrap or ellipsis. */
	private trim() {
		while (this.line.length && /^\s+$/.test(this.line.at(-1)!.text)) {
			this.line.pop()
		}

		let last = this.line.at(-1)
		this.width = last ? last.x + last.width : 0
	}

	/** Mix fonts on a shared baseline and retain only complete lines. */
	private commit() {
		let runs = this.line
		let ascent = 0
		let descent = 0
		if (!runs.length) {
			let empty = this.measure('', this.resolveFont({text: ''}))
			ascent = empty.ascent
			descent = empty.descent
		}

		for (let run of runs) {
			ascent = Math.max(ascent, run.ascent)
			descent = Math.max(descent, run.descent)
		}

		let height = ascent + descent
		if (this.height + height > this.heightLimit || this.lines.length >= this.lineLimit) {
			this.truncated = true
			return
		}

		this.lines.push({
			text: runs.map(run => run.text).join(''),
			x: 0,
			y: this.height + ascent,
			width: this.width,
			height,
			runs,
		})

		this.height += height
		this.line = []
		this.width = 0
	}

	/** Fit an ellipsis in the style of the final visible run. */
	private ellipsize(line: TextLine) {
		this.line = line.runs
		this.trim()
		let font = this.line.at(-1) ?? this.resolveFont({text: ''})
		let dots = this.measure('…', font)
		let limit = this.widthLimit

		while (this.line.length && this.width + dots.letterSpacing + dots.width > limit) {
			let last = this.line.pop()!
			let chars = graphemes(last.text)
			while (chars.length > 1) {
				chars.pop()
				let short = this.measure(chars.join(''), last)
				if (last.x + short.width + dots.letterSpacing + dots.width <= limit) {
					short.x = last.x
					this.line.push(short)
					break
				}
			}

			this.trim()
		}

		if (dots.width <= limit) {
			this.append(dots)
		}

		line.text = this.line.map(run => run.text).join('')
		line.width = this.width
	}

	/** Align after wrapping so auto width uses the widest line. */
	private align() {
		let width = this.widthLimit
		if (!Number.isFinite(width)) {
			width = this.lines.reduce((max, line) => Math.max(max, line.width), 0)
		}

		this.width = width
		let align = this.options.textAlign
		let ratio = align === 'right' ? 1 : align === 'center' ? 0.5 : 0
		for (let line of this.lines) {
			line.x = (width - line.width) * ratio
			for (let run of line.runs) {
				run.x += line.x
			}
		}
	}

	/** Final block width after wrapping. */
	get blockWidth(): number {
		return this.width
	}
}


/** Returns a cache key for all font properties available to a custom measurer. */
function fontKey(font: TextFont): string {
	let {fontStyle, fontWeight, fontSize, lineHeight, letterSpacing, fontFamily} = font
	return `${fontStyle}:${fontWeight}:${fontSize}:${lineHeight}:${letterSpacing}:${fontFamily}`
}
