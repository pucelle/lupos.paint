import type {Point} from 'ff-kit'
import type {Curve} from '../curve'


/** Compare candidates without allocating a displacement vector or computing a square root. */
export function distanceSquared(a: Readonly<Point>, b: Readonly<Point>): number {
	let dx = a.x - b.x
	let dy = a.y - b.y
	return dx * dx + dy * dy
}


/**
 * A distance minimum is an endpoint or a negative-to-positive zero of (B - P) dot B'.
 * Multiplying the Bernstein polynomials gives degree 3 for quadratics and 5 for cubics.
 * Drop the common positive derivative factor. Keep the coefficients in Bernstein form
 * so sign changes bound the number of roots even for loops and nearly straight paths.
 */
export function closestBezierPoint(
	curve: Curve,
	point: Point,
	first: Readonly<Point>,
	second?: Readonly<Point>
): Readonly<Point> {
	let start = curve.startPoint
	let end = curve.endPoint
	if (start.x === point.x && start.y === point.y) {
		return start
	}
	if (end.x === point.x && end.y === point.y) {
		return end
	}

	let coefficients: number[]
	if (second) {
		coefficients = [
			dot(start, point, start, first),
			(3 * dot(first, point, start, first) + 2 * dot(start, point, first, second)) / 5,
			(3 * dot(second, point, start, first) + 6 * dot(first, point, first, second) + dot(start, point, second, end)) / 10,
			(dot(end, point, start, first) + 6 * dot(second, point, first, second) + 3 * dot(first, point, second, end)) / 10,
			(2 * dot(end, point, first, second) + 3 * dot(second, point, second, end)) / 5,
			dot(end, point, second, end),
		]
	}
	else {
		coefficients = [
			dot(start, point, start, first),
			(2 * dot(first, point, start, first) + dot(start, point, first, end)) / 3,
			(dot(end, point, start, first) + 2 * dot(first, point, first, end)) / 3,
			dot(end, point, first, end),
		]
	}

	let closest = distanceSquared(start, point) <= distanceSquared(end, point) ? start : end
	return search(curve, point, closest, coefficients, 0, 1)
}


/** Dot a query-relative control point with a control polygon edge. */
function dot(control: Readonly<Point>, point: Point, from: Readonly<Point>, to: Readonly<Point>): number {
	return (control.x - point.x) * (to.x - from.x) + (control.y - point.y) * (to.y - from.y)
}


/** Subdivide only ambiguous intervals. Single sign changes isolate one stationary point. */
function search(
	curve: Curve,
	point: Point,
	closest: Readonly<Point>,
	values: number[],
	low: number,
	high: number
): Readonly<Point> {
	let changes = 0
	let sign = 0

	for (let value of values) {
		if (value !== 0) {
			let next = value < 0 ? -1 : 1
			if (sign && next !== sign) {
				changes++
			}
			sign = next
		}
	}

	if (!changes || changes === 1 && sign < 0) {
		return closest
	}

	let mid = (low + high) / 2

	if (changes === 1 || high - low < 1e-13) {
		let t = changes === 1 ? low + (high - low) * refine(values) : mid
		let candidate = curve.pointAt(t)
		return distanceSquared(candidate, point) < distanceSquared(closest, point) ? candidate : closest
	}

	// Split at half using de Casteljau. Reuse the original array for the right child.
	let left = [values[0]]

	for (let length = values.length - 1; length > 0; length--) {
		for (let i = 0; i < length; i++) {
			values[i] = (values[i] + values[i + 1]) / 2
		}
		left.push(values[0])
	}

	// A root exactly at the split is an endpoint of both children.
	if (values[0] === 0) {
		let candidate = curve.pointAt(mid)
		if (distanceSquared(candidate, point) < distanceSquared(closest, point)) {
			closest = candidate
		}
	}

	closest = search(curve, point, closest, left, low, mid)
	return search(curve, point, closest, values, mid, high)
}


/** Safeguarded Newton iteration on the isolated root in local parameter space. */
function refine(values: number[]): number {
	let degree = values.length - 1
	let low = 0
	let high = 1
	let t = 0.5

	for (let step = 0; step < 48; step++) {
		let u = 1 - t

		// The last two de Casteljau values are adjacent Bernstein sums of degree 2 or 4.
		// Evaluate them together without a scratch array or transient points.
		let a = u * u
		let b = 2 * u * t
		let c = t * t
		let left: number
		let right: number

		if (degree === 3) {
			left = a * values[0] + b * values[1] + c * values[2]
			right = a * values[1] + b * values[2] + c * values[3]
		}
		else {
			let w0 = a * a
			let w1 = 2 * a * b
			let w2 = 6 * a * c
			let w3 = 2 * b * c
			let w4 = c * c

			left = w0 * values[0] + w1 * values[1] + w2 * values[2] + w3 * values[3] + w4 * values[4]
			right = w0 * values[1] + w1 * values[2] + w2 * values[3] + w3 * values[4] + w4 * values[5]
		}

		let value = u * left + t * right
		if (value === 0) {
			break
		}
		if (value < 0) {
			low = t
		}
		else {
			high = t
		}

		let next = t - value / (degree * (right - left))
		if (Math.abs(next - t) < 1e-13) {
			break
		}

		t = next > low && next < high ? next : (low + high) / 2
	}

	return t
}
