import {Box} from 'ff-kit'
import {PaintDirty, PaintGraphic} from '../core'
import {measureText, TextAlign, TextFont, TextLayoutOptions, TextMeasurement, TextMeasurer, TextRun} from '../font-text'


/** Shared font, constraints and renderer-visible lines for plain and rich text. */
export abstract class TextBlock extends PaintGraphic implements TextLayoutOptions {

	/** Measurement with authored constraints, independent of the parent's allocation. */
	private natural: TextMeasurement | null = null

	/** Final line layout, reused until content or constraints change. */
	private layout: TextMeasurement | null = null

	/** Width and height supplied by a layout group. */
	private availableWidth: number | null = null
	private availableHeight: number | null = null

	/** Content in reading order. */
	protected abstract get content(): readonly TextRun[]

	/** Default color for runs without a color override. */
	private _color: string = 'black'

	get color(): string {
		return this._color
	}

	set color(value: string) {
		if (this._color !== value) {
			this._color = value
			this.invalidatePaint()
		}
	}

	/** CSS family list. */
	private _fontFamily: string = 'sans-serif'

	get fontFamily(): string {
		return this._fontFamily
	}

	set fontFamily(value: string) {
		if (this._fontFamily !== value) {
			this._fontFamily = value
			this.invalidateText()
		}
	}

	/** Size in local units. */
	private _fontSize: number = 14

	get fontSize(): number {
		return this._fontSize
	}

	set fontSize(value: number) {
		if (this._fontSize !== value) {
			this._fontSize = value
			this.invalidateText()
		}
	}

	/** Font style for unstyled text. */
	private _fontStyle: TextFont['fontStyle'] = 'normal'

	get fontStyle(): TextFont['fontStyle'] {
		return this._fontStyle
	}

	set fontStyle(value: TextFont['fontStyle']) {
		if (this._fontStyle !== value) {
			this._fontStyle = value
			this.invalidateText()
		}
	}

	/** Font weight for unstyled text. */
	private _fontWeight: TextFont['fontWeight'] = 'normal'

	get fontWeight(): TextFont['fontWeight'] {
		return this._fontWeight
	}

	set fontWeight(value: TextFont['fontWeight']) {
		if (this._fontWeight !== value) {
			this._fontWeight = value
			this.invalidateText()
		}
	}

	/** Line height as a multiple of the font size. */
	private _lineHeight: number = 1.2

	get lineHeight(): number {
		return this._lineHeight
	}

	set lineHeight(value: number) {
		if (this._lineHeight !== value) {
			this._lineHeight = value
			this.invalidateText()
		}
	}

	/** Space between graphemes in local units. */
	private _letterSpacing: number = 0

	get letterSpacing(): number {
		return this._letterSpacing
	}

	set letterSpacing(value: number) {
		if (this._letterSpacing !== value) {
			this._letterSpacing = value
			this.invalidateText()
		}
	}

	/** Alignment within the final width. */
	private _textAlign: TextAlign = 'left'

	get textAlign(): TextAlign {
		return this._textAlign
	}

	set textAlign(value: TextAlign) {
		if (this._textAlign !== value) {
			this._textAlign = value
			this.invalidateText()
		}
	}

	/** Wrap width or Infinity for automatic width. */
	private _width: number = Infinity

	get width(): number {
		return this._width
	}

	set width(value: number) {
		if (this._width !== value) {
			this._width = value
			this.invalidateText()
		}
	}

	/** Maximum visible height. */
	private _height: number = Infinity

	get height(): number {
		return this._height
	}

	set height(value: number) {
		if (this._height !== value) {
			this._height = value
			this.invalidateText()
		}
	}

	/** Maximum number of lines to retain. */
	private _maxLines: number = Infinity

	get maxLines(): number {
		return this._maxLines
	}

	set maxLines(value: number) {
		if (this._maxLines !== value) {
			this._maxLines = value
			this.invalidateText()
		}
	}

	/** Show an ellipsis on overflow. */
	private _ellipsis: boolean = true

	get ellipsis(): boolean {
		return this._ellipsis
	}

	set ellipsis(value: boolean) {
		if (this._ellipsis !== value) {
			this._ellipsis = value
			this.invalidateText()
		}
	}

	/** Collapse empty content to zero height. */
	private _collapsible: boolean = false

	get collapsible(): boolean {
		return this._collapsible
	}

	set collapsible(value: boolean) {
		if (this._collapsible !== value) {
			this._collapsible = value
			this.invalidateText()
		}
	}

	/** Round the measured box up to whole local units. */
	private _rounded: boolean = true

	get rounded(): boolean {
		return this._rounded
	}

	set rounded(value: boolean) {
		if (this._rounded !== value) {
			this._rounded = value
			this.invalidateText()
		}
	}

	/** Override the browser or approximate host metrics. */
	private _measurer: TextMeasurer = measureText

	get measurer(): TextMeasurer {
		return this._measurer
	}

	set measurer(value: TextMeasurer) {
		if (this._measurer !== value) {
			this._measurer = value
			this.invalidateText()
		}
	}

	/** Final line positions are shared by every renderer. */
	get lines() {
		return this.layout?.lines ?? []
	}

	/** Whether the current constraints hid content. */
	get truncated() {
		return this.layout?.truncated ?? false
	}

	/** Remeasure after editing content or when the host loads a new font. */
	invalidateText() {
		this.natural = null
		this.invalidate(PaintDirty.Geometry)
	}

	/** Keep authored dimensions separate from parent constraints. */
	override setLayoutSize(width: number | null, height: number | null) {
		if (width !== this.availableWidth || height !== this.availableHeight) {
			this.availableWidth = width
			this.availableHeight = height
			this.invalidateLayout()
		}
	}

	/** A child moving to another group has no allocation until arranged. */
	override $resetLayoutOffset() {
		super.$resetLayoutOffset()
		this.availableWidth = null
		this.availableHeight = null
		this.layout = null
	}

	/** Natural dimensions for the parent's measurement pass. */
	protected override measure() {
		this.natural ??= new TextMeasurement(this, this.content)
		return this.boxOf(this.natural)
	}

	/** Reflow only if placement supplied stricter constraints. */
	override $updateBounds() {
		let width = Math.min(this.width, this.availableWidth ?? Infinity)
		let height = Math.min(this.height, this.availableHeight ?? Infinity)

		if (width === this.width && height === this.height) {
			this.layout = this.natural
		}
		else {
			this.layout = new TextMeasurement(this, this.content, width, height)
		}

		this.bounds = this.layout ? this.boxOf(this.layout) : null
	}

	/** Round once at the edge of the text block, preserving fractional advances. */
	private boxOf(layout: TextMeasurement) {
		let width = layout.blockWidth
		let height = layout.height
		return new Box(0, 0, this.rounded ? Math.ceil(width) : width, this.rounded ? Math.ceil(height) : height)
	}
}


/** Plain text retains its own lines even when wrapped. */
export class Text extends TextBlock {

	/** Text including explicit line breaks. */
	private value: string

	constructor(text = '') {
		super()
		this.value = text
	}

	/** Authored text, independent of wrapping and ellipsis. */
	get text() {
		return this.value
	}

	set text(value: string) {
		if (value !== this.value) {
			this.value = value
			this.invalidateText()
		}
	}

	/** A single run uses all the block defaults. */
	protected override get content() {
		return [{text: this.value}]
	}
}
