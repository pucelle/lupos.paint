import {Text} from 'lupos.paint'
import {TextMeasurement} from '/paint/elements/helpers/font-text/text-measurement.js'
import {measure, median, ROUNDS} from './benchmark-helpers.mjs'


/** Compares short labels, repeated tokens, and fallback wrapping using browser fonts. */
function benchmarkText(name, value, spacing = 0) {
	let text = new Text(value)
	text.fontFamily = 'Arial'
	text.letterSpacing = spacing
	let runs = [{text: value}]

	/** Count calls to the measurer separately so instrumentation does not affect the timing rounds. */
	let original = text.measurer
	let calls = 0
	text.measurer = (token, font) => {
		calls++
		return original(token, font)
	}

	let sample = new TextMeasurement(text, runs, 180)
	let layoutCalls = calls
	let minimum = sample.getMinWidth()
	let intrinsicCalls = calls - layoutCalls
	text.measurer = original

	/** Creates a fresh layout without reusing the element's completed lines. */
	function layout() {
		let result = new TextMeasurement(text, runs, 180)
		if (result.lines.length !== sample.lines.length || result.height !== sample.height) {
			throw new Error('Unstable text layout for ' + name)
		}
	}

	/** Measures the minimum width independently of initial wrapping. */
	function intrinsic() {
		if (sample.getMinWidth() !== minimum) {
			throw new Error('Unstable minimum width for ' + name)
		}
	}

	let layouts = []
	let widths = []
	for (let i = 0; i < ROUNDS; i++) {
		layouts.push(measure(layout, 1))
		widths.push(measure(intrinsic, 1))
	}

	return {name, layoutCalls, intrinsicCalls, layoutUs: median(layouts), intrinsicUs: median(widths)}
}


let repeated = 'hello world '.repeat(64)
let rows = [
	benchmarkText('short label', 'Hello world'),
	benchmarkText('repeated words', repeated),
	benchmarkText('letter spacing', repeated, 1),
	benchmarkText('CJK', '漢字測量'.repeat(128)),
	benchmarkText('emoji', '👩‍💻é'.repeat(128)),
]

await fetch('/metrics', {method: 'POST', body: JSON.stringify(rows)})
