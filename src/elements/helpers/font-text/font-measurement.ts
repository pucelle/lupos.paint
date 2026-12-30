/** Font properties inherited by a text run. */
export interface TextFont {

	/** A CSS font family or fallback list. */
	fontFamily: string

	/** Size in local units. */
	fontSize: number

	/** Weight supplied to the font provider. */
	fontWeight: number | 'normal' | 'bold'

	/** Font face style. */
	fontStyle: 'normal' | 'italic' | 'oblique'

	/** Space between graphemes in local units. */
	letterSpacing: number

	/** Line height as a multiple of font size. */
	lineHeight: number
}


/** Measured advance and optional distances to the alphabetic baseline. */
interface TextMetricsResult {

	/** Advance before letter spacing. */
	width: number

	/** Distance above the baseline. */
	ascent?: number

	/** Distance below the baseline. */
	descent?: number
}


/** Supply a host measurer for precise layout without a browser canvas. */
export type TextMeasurer = (text: string, font: Readonly<TextFont>) => TextMetricsResult


/** Keep combining marks and emoji sequences together when breaking long words. */
const GRAPHEMES = new Intl.Segmenter(undefined, {granularity: 'grapheme'})


/** Split text into visible characters for wrapping, spacing and truncation. */
export function graphemes(text: string): string[] {
	return Array.from(GRAPHEMES.segment(text), part => part.segment)
}
