import {Matrix, Point, Vector} from 'ff-kit'
import {unitArcAngles} from './arc-parameter'


/** Represents the center and angles of an elliptical arc defined by its endpoints. */
interface EllipseParameter {

	/** The axes fitted to the chord. */
	radius: Vector

	/** The center of the ellipse in the original coordinate system. */
	center: Point

	/** Angle in radians. */
	startAngle: number

	/** Angle in radians. */
	endAngle: number
}


/** Returns the center and angles of an elliptical arc by mapping its chord to the unit circle. */
export function calcPathEllipseParameter(
	start: Point,
	end: Point,
	radius: Vector,
	xAxisAngle: number,
	largeArcFlag: number,
	clockwiseFlag: number,
): EllipseParameter {
	let cosFi = Math.cos(xAxisAngle)
	let sinFi = Math.sin(xAxisAngle)

	// A collapsed axis has no unique inverse when mapping the chord to the unit circle.
	let axes = new Matrix(
		radius.x * cosFi, radius.x * sinFi,
		-radius.y * sinFi, radius.y * cosFi,
		0, 0
	)
	let inverse = axes.tryInverse() ?? Matrix.zero()
	let {x: dx, y: dy} = inverse.transformVector(Vector.fromDiff(start, end))
	let {startAngle, endAngle, scale} = unitArcAngles(dx, dy, largeArcFlag, clockwiseFlag)
	
	if (scale > 1) {
		radius = radius.multiplyScalar(scale)
	}

	let x = radius.x * Math.cos(startAngle)
	let y = radius.y * Math.sin(startAngle)
	let cx = start.x - x * cosFi + y * sinFi
	let cy = start.y - x * sinFi - y * cosFi

	return {center: new Point(cx, cy), startAngle, endAngle, radius}
}
