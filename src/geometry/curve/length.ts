/** Returns the fraction of the total length, using the start for a collapsed curve. */
export function lengthRatio(length: number, total: number): number {
	return total === 0 ? 0 : length / total
}
