import type {Point} from 'ff-kit'
import {CubicBezierCurve} from '../../curves'


/** Whether the length of a miter in stroke radii fits the limit for this turn. */
export function withinMiterLimit(cosine: number, limit: number): boolean {

	// The ratio is 1 / cos(turn / 2). Squaring avoids the square root.
	return limit * limit * (1 + cosine) >= 2
}


/** Approximates a rounded join using the intersection of the two edge tangents. */
export function calcRoundLineJoinBezierCurve(start: Point, end: Point, intersection: Point): CubicBezierCurve {
	let control1 = start.mix(intersection, 0.552)
	let control2 = end.mix(intersection, 0.552)

	return new CubicBezierCurve(start, end, control1, control2)
}
