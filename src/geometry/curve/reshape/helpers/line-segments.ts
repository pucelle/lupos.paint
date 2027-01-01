import {Point, RadialLine, Vector} from 'ff-kit'
import {CubicBezierCurve, type Curve} from '../../curves'


/** Represents the join between two sampled edges of a stroke. */
interface LineSegmentsConnectResult {

	/** The outgoing ray of the first edge. */
	radial1: RadialLine

	/** The incoming ray of the second edge. */
	radial2: RadialLine

	/** The intersection of the rays. */
	point: Point

	/** Whether the join extends the edges instead of trimming them. */
	outerIntersected: boolean
}


/**
 * Trims overlapping samples at an inner join.
 * Returns `null` when the edges need a direct connection instead.
 */
export function connectTwoLineSegments(segments1: Point[], segments2: Point[]): LineSegmentsConnectResult | null {
	let i = segments1.length - 1
	let j = 0
	let radial1 = makeRadial(segments1, i, 1)
	let radial2 = makeRadial(segments2, j, -1)

	while (true) {
		let intersection = radial1.intersect(radial2)
		if (!intersection) {
			return null
		}

		let {miu, niu, point} = intersection
		if (!Number.isFinite(miu) || !Number.isFinite(niu)) {
			return null
		}

		if (intersection.intersected) {
			let outerIntersected = i === segments1.length - 1 && j === 0

			// Keep one endpoint on each side for the caller to replace with the join.
			if (i < segments1.length - 2) {
				segments1.length = i + 2
			}
			if (j > 1) {
				segments2.splice(0, j - 1)
			}

			return {radial1, radial2, point, outerIntersected}
		}

		// A short dash may end before the inner edges meet.
		if (miu < 0) {
			if (i === 0) {
				return null
			}
			radial1 = makeRadial(segments1, --i, 1)
		}

		if (niu < 0) {
			if (j === segments2.length - 1) {
				return null
			}
			radial2 = makeRadial(segments2, ++j, -1)
		}
	}
}


/** Returns the ray along a sampled edge in the specified direction. */
export function makeRadial(points: Point[], index: number, direction: 1 | -1): RadialLine {
	let point = points[index]
	let next = index + direction
	let tangent = next >= 0 && next < points.length
		? Vector.fromDiff(points[next], point)
		: Vector.fromDiff(point, points[index - direction])

	return new RadialLine(point, tangent.normalizeSelf())
}


/** Returns the stroke direction at a curve endpoint, even with a repeated Bézier control point. */
export function strokeEndpointDirection(curve: Curve, end: 0 | 1): Vector {
	let tangent = curve.tangentAt(end)
	if (tangent.isZero()) {
		let start = curve.startPoint
		let finish = curve.endPoint
		
		if (curve instanceof CubicBezierCurve) {
			if (end && !curve.controlPoint1.equals(finish)) {
				start = curve.controlPoint1
			}
			else if (!end && !curve.controlPoint2.equals(start)) {
				finish = curve.controlPoint2
			}
		}
		tangent = Vector.fromDiff(finish, start)
	}

	return tangent.normalizeSelf()
}
