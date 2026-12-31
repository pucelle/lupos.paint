import {NumberUtils} from 'ff-kit'


/** Main-axis requirements after resolving the child's natural dimensions. */
export interface FlexAllocationItem {

	/** The allocated main-axis size, excluding margins. */
	main: number

	/** Preferred size before growing or shrinking. */
	basis: number

	/** Smallest slot. */
	min: number

	/** Largest slot. */
	max: number

	/** Relative growth factor. */
	grow: number

	/** Shrink factor applied to the preferred basis. */
	shrink: number
}


/** Assigns main-axis sizes in place. A null allocation keeps each clamped basis. */
export function allocateFlex(available: number | null, items: readonly FlexAllocationItem[]) {
	let used = 0

	for (let item of items) {
		item.main = NumberUtils.clamp(item.basis, item.min, item.max)
		used += item.main
	}

	if (available === null || available === used) {
		return
	}

	let remaining = available - used
	let growing = remaining > 0
	let weights = items.map(item => Math.max(0, growing ? item.grow : item.shrink * item.basis))

	while (remaining !== 0) {
		let total = weights.reduce((sum, weight) => sum + weight, 0)
		if (!total) {
			break
		}

		let clamped = false

		for (let i = 0; i < items.length; i++) {
			if (!weights[i]) {
				continue
			}

			// Divide last so an integral share stays exact at a text wrapping boundary.
			let item = items[i]
			let next = item.main + remaining * weights[i] / total
			let size = NumberUtils.clamp(next, item.min, item.max)
			
			if (next !== size) {
				weights[i] = 0
				clamped = true
			}

			item.main = size
		}

		if (!clamped) {
			break
		}

		remaining = available - items.reduce((sum, item) => sum + item.main, 0)
	}
}
