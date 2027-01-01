import {NumberUtils, Point} from 'ff-kit'


/** Represents the center and directed angles of a circular arc defined by its endpoints. */
interface ArcParameter {

	/** The radius fitted to the chord. */
	radius: number

	/** The center of the arc in the original coordinate system. */
	center: Readonly<Point>

	/** The starting angle in radians. */
	startAngle: number

	/** The ending angle in radians, unwrapped in the requested sweep direction. */
	endAngle: number
}


/** Returns the center and angles of a circular arc by scaling its chord to the unit circle. */
export function calcPathArcParameter(
	start: Point,
	end: Point,
	radius: number,
	largeArcFlag: number,
	clockwiseFlag: number
): ArcParameter {
	let dx = (start.x - end.x) / radius
	let dy = (start.y - end.y) / radius
	let {startAngle, endAngle, scale} = unitArcAngles(dx, dy, largeArcFlag, clockwiseFlag)
	
	radius *= scale

	let cx = start.x - radius * Math.cos(startAngle)
	let cy = start.y - radius * Math.sin(startAngle)

	return {center: new Point(cx, cy), startAngle, endAngle, radius}
}


/** Returns the start and end angles of a unit arc from the chord vector pointing from end to start. */
export function unitArcAngles(
	dx: number,
	dy: number,
	largeArcFlag: number,
	clockwiseFlag: number
): {startAngle: number; endAngle: number; scale: number} {
	let direction = clockwiseFlag ? -1 : 1
	let halfChord = Math.sqrt(dx * dx + dy * dy) / 2

	// Enlarge both axes together when the chord exceeds the diameter.
	let half = Math.asin(NumberUtils.clamp(halfChord * direction, -1, 1))
	if (largeArcFlag) {
		half = Math.PI * direction - half
	}

	let middle = Math.atan2(-dx * direction, dy * direction)
	return {startAngle: middle + half, endAngle: middle - half, scale: Math.max(1, halfChord)}
}
