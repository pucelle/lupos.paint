import {NumberUtils} from 'ff-kit'


/** Main-axis requirements after resolving the child's natural dimensions. */
export interface FlexAllocationItem {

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


/** Slot sizes and any space that cannot be allocated. */
export interface FlexAllocation {

	/** One slot per item in the original order. */
	sizes: number[]

	/** Negative values indicate overflow. */
	remaining: number
}


/** Freeze constrained slots permanently and redistribute only the unconsumed space. */
export function allocateFlex(available: number, items: readonly FlexAllocationItem[]): FlexAllocation {
	let sizes = items.map(item => NumberUtils.clamp(item.basis, item.min, item.max))
	let remaining = available - sizes.reduce((sum, size) => sum + size, 0)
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
			let next = sizes[i] + remaining * weights[i] / total
			let size = NumberUtils.clamp(next, items[i].min, items[i].max)
			if (next !== size) {
				weights[i] = 0
				clamped = true
			}

			sizes[i] = size
		}

		remaining = available - sizes.reduce((sum, size) => sum + size, 0)
		
		if (!clamped) {
			break
		}
	}

	return {sizes, remaining}
}
