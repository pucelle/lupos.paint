import type {CurvePath} from '../curve-path'
import type {CubicBezierCurve} from '../../curves'


/** Pairs corresponding cubic segments so each animation frame can interpolate their control points. */
export function pairCurves(
	from: CurvePath,
	to: CurvePath
): {left: CubicBezierCurve[]; right: CubicBezierCurve[]} {
	if (from.closed !== to.closed) {
		throw new Error('Both paths must be open or both closed.')
	}

	let left = from.curves.flatMap(curve => curve.toCubicBezierCurves())
	let right = to.curves.flatMap(curve => curve.toCubicBezierCurves())
	if (!left.length || !right.length) {
		throw new Error('Path mixing requires drawable segments.')
	}

	if (left.length === right.length) {
		return {left, right}
	}

	let leftBounds = boundaries(left)
	let rightBounds = boundaries(right)
	let cuts = [...new Set([...leftBounds, ...rightBounds])].sort((a, b) => a - b)

	return {
		left: split(left, leftBounds, cuts),
		right: split(right, rightBounds, cuts),
	}
}


/**
 * Returns segment boundaries as fractions of the total length.
 * A stationary path uses equal intervals.
 */
function boundaries(curves: CubicBezierCurve[]): number[] {
	let lengths = [0]
	let total = 0

	for (let curve of curves) {
		if (!isStationary(curve)) {
			total += curve.getLength()
		}

		lengths.push(total)
	}

	return lengths.map((length, index) => total ? length / total : index / curves.length)
}


/**
 * Returns whether all control points and endpoints coincide,
 * avoiding rounding errors from sampling.
 */
function isStationary(curve: CubicBezierCurve): boolean {
	let point = curve.startPoint
	return point.equals(curve.endPoint)
		&& point.equals(curve.controlPoint1)
		&& point.equals(curve.controlPoint2)
}


/** Splits cubic curves at shared distance boundaries using each curve's local parameters. */
function split(curves: CubicBezierCurve[], bounds: number[], cuts: number[]): CubicBezierCurve[] {
	let pieces: CubicBezierCurve[] = []
	let index = 0
	let start = 0

	for (let i = 1; i < cuts.length; i++) {
		while (bounds[index + 1] <= cuts[i - 1]) {
			index++
			start = 0
		}

		let curve = curves[index]
		let distance = (cuts[i] - bounds[index]) / (bounds[index + 1] - bounds[index])
		let end = distance === 1 || isStationary(curve) ? distance : curve.mapU2T(distance)
		pieces.push(curve.partOf(start, end))
		start = end
	}

	return pieces
}
