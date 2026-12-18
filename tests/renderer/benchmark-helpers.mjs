import {CurvePath} from 'lupos.paint'


/** Alternating timing rounds for each pair of methods. */
export const ROUNDS = 7


/** Repeat fast batches to keep sub-microsecond results above the browser timer resolution. */
export function measure(batch, samples) {
	let start = performance.now()
	let elapsed = 0
	let batches = 0
	do {
		batch()
		batches++
		elapsed = performance.now() - start
	} while (elapsed < 5)

	return elapsed * 1000 / (samples * batches)
}


/** Median of per-batch mean query times in microseconds. */
export function median(values) {
	values.sort((a, b) => a - b)
	return Number(values[Math.floor(values.length / 2)].toFixed(3))
}


/** Closed wavy contour with exactly count cubic segments and an anchor on the right. */
export function contour(count, radius, amplitude = 12) {
	let path = new CurvePath()
	let step = 2 * Math.PI / count

	/** Alternate radial bulges on the two controls of each segment. */
	function point(angle, r) {
		return [128 + r * Math.cos(angle), 128 + r * Math.sin(angle)]
	}

	let first = point(0, radius)
	path.moveTo(...first)
	for (let i = 0; i < count; i++) {
		let end = i === count - 1 ? first : point((i + 1) * step, radius)
		path.cubicBezierTo(
			...end,
			...point((i + 1 / 3) * step, radius + amplitude),
			...point((i + 2 / 3) * step, radius - amplitude)
		)
	}
	path.closePath()
	return path
}
