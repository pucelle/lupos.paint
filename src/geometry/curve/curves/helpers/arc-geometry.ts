import {MathUtils, Matrix, type Point, Vector} from 'ff-kit'
import type {ArcCurve} from '../arc'
import type {EllipseCurve} from '../ellipse'
import {CubicBezierCurve} from '../cubic-bezier'


/** Returns `1` if the selected sweep exceeds half a turn, or `0` otherwise. */
export function subarcFlag(curve: ArcCurve | EllipseCurve, startT: number, endT: number): 0 | 1 {
	let {startAngle, endAngle} = curve
	let start = MathUtils.mix(startAngle, endAngle, startT)
	let end = MathUtils.mix(startAngle, endAngle, endT)
	return Math.abs(end - start) > Math.PI ? 1 : 0
}


/** Map periodic extrema to increasing parameters, including counterclockwise sweeps. */
export function arcExtremeTs(curve: ArcCurve | EllipseCurve, angle: number, period = Math.PI): number[] {
	let {startAngle, endAngle} = curve
	let min = Math.min(startAngle, endAngle)
	let max = Math.max(startAngle, endAngle)

	return MathUtils.pickPeriodicValuesInRange(angle, period, min, max)
		.map(value => (value - startAngle) / (endAngle - startAngle))
		.filter(t => t > 0 && t < 1)
		.sort((a, b) => a - b)
}


/** Project onto a circular sweep, preserving exact endpoint objects for stroke caps. */
export function closestCircularPoint(
	curve: ArcCurve | EllipseCurve,
	point: Point,
	rotation = 0
): Readonly<Point> {
	let {startAngle, endAngle, center} = curve
	let angle = Math.atan2(point.y - center.y, point.x - center.x) - rotation
	let min = Math.min(startAngle, endAngle)
	let max = Math.max(startAngle, endAngle)
	let closest = MathUtils.pickClosestPeriodicValueInRange(angle, Math.PI * 2, min, max)

	if (closest === startAngle) {
		return curve.startPoint
	}
	
	if (closest === endAngle) {
		return curve.endPoint
	}

	return curve.pointAt((closest - startAngle) / (endAngle - startAngle))
}


/** Match endpoints, tangents and midpoint on each arc of at most 120 degrees. */
export function arcToCubics(curve: ArcCurve | EllipseCurve): CubicBezierCurve[] {
	let sweep = curve.endAngle - curve.startAngle
	let count = Math.ceil(Math.abs(sweep) / (Math.PI * 2 / 3))
	let curves: CubicBezierCurve[] = []

	if (count === 0) {
		return curves
	}

	// Tangents are derivatives with respect to the full sweep parameter.
	let scale = 4 * Math.tan(sweep / count / 4) / (3 * sweep)
	let start = curve.startPoint

	for (let i = 0; i < count; i++) {
		let end = i + 1 === count ? curve.endPoint : curve.pointAt((i + 1) / count)
		let control1 = start.add(curve.tangentAt(i / count).multiplyScalarSelf(scale))
		let control2 = end.add(curve.tangentAt((i + 1) / count).multiplyScalarSelf(-scale))

		curves.push(new CubicBezierCurve(start, end, control1, control2))
		start = end
	}

	return curves
}

/** Recover orthogonal axes after transforming an ellipse, including shear. */
export function transformEllipseAxes(
	matrix: Matrix,
	rx: number,
	ry: number,
	rotation: number
): {radius: Vector; angle: number} {
	let basis = Matrix.i().scaleSelf(rx, ry).rotateSelf(rotation).preMultiplySelf(matrix)
	let {a, b, c, d} = basis

	// The eigenvectors of basis * transpose(basis) give the principal axes.
	let xx = a * a + c * c
	let yy = b * b + d * d
	let xy = a * b + c * d
	let angle = Math.atan2(2 * xy, xx - yy) / 2
	let major = Math.sqrt((xx + yy + Math.hypot(xx - yy, 2 * xy)) / 2)
	let minor = major ? Math.abs(basis.getDeterminant()) / major : 0

	return {radius: new Vector(major, minor), angle}
}
