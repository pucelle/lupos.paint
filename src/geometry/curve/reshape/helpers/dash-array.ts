/** Represents a gap followed by a painted interval, in pattern units. */
interface DashItem {

	/** Empty length in front. */
	empty: number

	/** Solid length after empty. */
	solid: number
}


/** Iterates the visible intervals of a repeating dash pattern. */
export class DashArrayGenerator {

	/** The alternating lengths of painted and empty intervals. */
	private dashArray: number[]

	/** The starting position within the repeating pattern. */
	private dashOffset: number

	constructor(
		dashArray: number[],
		dashOffset: number
	) {
		if (dashArray.length === 0) {
			throw new Error(`Dash array must contain at least one value!`)
		}

		this.dashArray = dashArray
		this.dashOffset = dashOffset
	}

	/** Starts at the requested offset and stops immediately for a gap-only pattern. */
	*iterate(): Iterable<DashItem> {
		let pattern = this.dashArray
		let count = pattern.length

		// Odd patterns swap painted intervals and gaps on the second repetition.
		if (count % 2 === 0 && !pattern.some((length, i) => i % 2 === 0 && length > 0)) {
			return
		}

		let period = pattern.reduce((sum, length) => sum + length, 0)
		if (count % 2) {
			period *= 2
		}

		let offset = this.dashOffset - Math.floor(this.dashOffset / period) * period
		let index = 0

		while (index < count * 2 && offset > pattern[index % count]) {
			offset -= pattern[index % count]
			index++
		}

		let remaining = pattern[index % count] - offset
		if (index % 2 === 0) {
			yield {empty: 0, solid: remaining}
			index++
		}
		else {
			yield {empty: remaining, solid: pattern[(index + 1) % count]}
			index += 2
		}

		while (true) {
			yield {
				empty: pattern[index % count],
				solid: pattern[(index + 1) % count],
			}
			
			index += 2
		}
	}
}
