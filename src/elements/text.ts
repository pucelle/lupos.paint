import {PaintElementFlags, PaintElementType} from '../core/paint-types'
import {Box} from 'ff-kit'
import {IntrinsicSizes, LayoutAxis, LayoutConstraints} from '../core/layout-types'
import {PaintDirty} from '../core/dirty'
import {PaintGraphic} from '../core/nodes/graphic'
import {measureText, TextAlign, TextFont, TextLayoutOptions, TextMeasurement, TextMeasurer, TextRun} from './helpers/font-text'


/** Shared font, constraints and renderer-visible lines for plain and rich text. */
export abstract class TextBlock extends PaintGraphic implements TextLayoutOptions {

	static {
		this.defineElementType(PaintElementType.None, PaintElementFlags.TextBlock)
	}

	/** Measurement with authored constraints, independent of the parent's allocation. */
	private natural: TextMeasurement | null = null

	/** Final line layout, reused until content or constraints change. */
	private displayed: TextMeasurement | null = null

	/** A speculative query never replaces the lines currently displayed. */
	private constrained: {width: number, height: number, result: TextMeasurement} | null = null

	/** Unwrapped advances are independent of the current allocation. */
	private advances: IntrinsicSizes | null = null

	/** Parent widths wrap text and parent heights limit complete lines. */
	override get layoutAxes(): LayoutAxis {
		return LayoutAxis.Both
	}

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
			this.invalidateWrapping()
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
			this.invalidateWrapping()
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
			this.invalidateWrapping()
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
			this.invalidateWrapping()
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
			this.invalidateWrapping()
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
	get lines(): TextMeasurement['lines'] {
		return this.displayed?.lines ?? []
	}

	/** Whether the current constraints hid content. */
	get truncated(): boolean {
		return this.displayed?.truncated ?? false
	}

	/** Remeasure after editing content or when the host loads a new font. */
	invalidateText() {
		this.advances = null
		this.invalidateWrapping()
	}

	/** Reuse the intrinsic advances when only the wrapping limits change. */
	private invalidateWrapping() {
		this.natural = null
		this.constrained = null
		this.invalidate(PaintDirty.Geometry)
	}

	/** A child moving to another group has no allocation until arranged. */
	override $resetLayout() {
		super.$resetLayout()
		this.displayed = null
	}

	/** Natural dimensions for the parent's measurement pass. */
	protected override measure(): Box {
		this.natural ??= new TextMeasurement(this, this.content)
		return this.boxOf(this.natural)
	}

	/** Ignore wrapping and truncation, retaining hard breaks and per-run fonts. */
	protected override measureIntrinsic(): IntrinsicSizes {
		if (!this.advances) {
			let full = this.width === Infinity && this.natural && !this.natural.truncated
				? this.natural
				: new TextMeasurement(this, this.content, Infinity, Infinity, Infinity)

			let round = this.rounded ? Math.ceil : (value: number) => value
			
			this.advances = {
				minWidth: round(full.getMinWidth()),
				maxWidth: round(full.blockWidth),
				minHeight: round(full.lines[0]?.height ?? 0),
				maxHeight: Infinity,
			}
		}

		return this.advances
	}

	/** Wrap short text only when necessary and honor an exact allocation. */
	protected override measureConstrained(limits: LayoutConstraints): Box {
		let box = this.boxOf(this.reflow(limits))
		box.width = limits.constrainWidth(box.width)
		box.height = limits.constrainHeight(box.height)
		return box
	}

	/** Share a measurement between a parent query and the ensuing presentation. */
	private reflow(limits: LayoutConstraints): TextMeasurement {
		this.natural ??= new TextMeasurement(this, this.content)
		let width = limits.constrainWidth(this.natural.blockWidth)
		let height = Math.min(this.height, limits.maxHeight)

		if (width === this.natural.blockWidth && height >= this.natural.height) {
			return this.natural
		}

		if (this.constrained?.width !== width || this.constrained.height !== height) {
			let result = new TextMeasurement(this, this.content, width, height)
			this.constrained = {width, height, result}
		}

		return this.constrained.result
	}

	/** Publish the selected lines only after the parent has finished placement. */
	override $updateBounds() {
		super.$updateBounds()
		this.displayed = this.reflow(LayoutConstraints.exact(this.allocatedWidth, this.allocatedHeight))
	}

	/** Round once at the edge of the text block, preserving fractional advances. */
	private boxOf(layout: TextMeasurement): Box {
		let width = layout.blockWidth
		let height = layout.height
		return new Box(0, 0, this.rounded ? Math.ceil(width) : width, this.rounded ? Math.ceil(height) : height)
	}
}


/** Plain text retains its own lines even when wrapped. */
export class Text extends TextBlock {

	static {
		this.defineElementType(PaintElementType.Text)
	}

	/** Text including explicit line breaks. */
	private value: string

	constructor(text = '') {
		super()
		this.value = text
	}

	/** Authored text, independent of wrapping and ellipsis. */
	get text(): string {
		return this.value
	}

	set text(value: string) {
		if (value !== this.value) {
			this.value = value
			this.invalidateText()
		}
	}

	/** A single run uses all the block defaults. */
	protected override get content(): {text: string}[] {
		return [{text: this.value}]
	}
}
