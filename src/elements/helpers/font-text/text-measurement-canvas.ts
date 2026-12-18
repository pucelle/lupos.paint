import {graphemes, TextMeasurer} from './font-measurement'


/** Created lazily so importing the package works without a DOM. */
let context: CanvasRenderingContext2D | null = null


/** Browser font metrics, with an approximate advance for non-browser hosts. */
export const measureText: TextMeasurer = (text, font) => {
	if (!context && typeof document !== 'undefined') {
		context = document.createElement('canvas').getContext('2d')
	}

	if (!context) {
		return {width: graphemes(text).length * font.fontSize * 0.6}
	}

	let {fontStyle, fontWeight, fontSize, fontFamily} = font
	context.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`
	let metrics = context.measureText(text)

	return {
		width: metrics.width,
		ascent: metrics.fontBoundingBoxAscent,
		descent: metrics.fontBoundingBoxDescent,
	}
}
