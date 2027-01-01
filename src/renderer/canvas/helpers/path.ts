import {type CurvePath, CurveType} from '../../../geometry'
import type {Circle, Ellipse, Line, Rect, ShapePath} from '../../../elements'


/** Common primitives bypass curve allocation and serialization altogether. */
export function primitivePath(shape: Rect | Circle | Ellipse | Line): Path2D | null {
	let path = new Path2D()
	if (shape.isRect()) {
		if (shape.actualWidth <= 0 || shape.actualHeight <= 0) {
			return null
		}

		let {rx, ry} = shape.cornerRadii
		if (!rx || !ry) {
			path.rect(0, 0, shape.actualWidth, shape.actualHeight)
		}
		else if (path.roundRect) {
			path.roundRect(0, 0, shape.actualWidth, shape.actualHeight, {x: rx, y: ry})
		}
		else {
			return createCanvasPath(shape.getPath())
		}
	}
	else if (shape.isCircle()) {
		if (shape.r <= 0) {
			return null
		}

		path.arc(shape.cx, shape.cy, shape.r, 0, 2 * Math.PI)
		path.closePath()
	}
	else if (shape.isPath()) {
		path.moveTo(shape.x1, shape.y1)
		path.lineTo(shape.x2, shape.y2)
	}
	else {
		if (shape.rx <= 0 || shape.ry <= 0) {
			return null
		}
		
		path.ellipse(shape.cx, shape.cy, shape.rx, shape.ry, shape.xAxisAngle, 0, 2 * Math.PI)
		path.closePath()
	}

	return path
}


/** Creates a native path from each subpath's cached commands. */
export function createCanvasPath(geometry: ShapePath): Path2D {
	let path = new Path2D()
	if (!geometry) {
		return path
	}

	if ('curvePaths' in geometry) {
		for (let subpath of geometry.curvePaths) {
			appendPath(path, subpath)
		}
	}
	else {
		appendPath(path, geometry)
	}

	return path
}


/** Appends one subpath without flattening the whole group into a temporary array. */
function appendPath(path: Path2D, geometry: CurvePath) {
	for (let part of geometry.toJSON()) {
		switch (part.type) {
			case CurveType.MoveTo:
				path.moveTo(part.x, part.y)
				break

			case CurveType.LineTo:
				path.lineTo(part.x, part.y)
				break

			case CurveType.QuadraticBezierTo:
				path.quadraticCurveTo(part.cx, part.cy, part.x, part.y)
				break

			case CurveType.CubicBezierTo:
				path.bezierCurveTo(part.cx1, part.cy1, part.cx2, part.cy2, part.x, part.y)
				break

			case CurveType.ArcTo:
				path.arc(part.cx!, part.cy!, part.r, part.startAngle!, part.endAngle!, !part.clockwiseFlag)
				break

			case CurveType.EllipseTo:
				path.ellipse(
					part.cx!, part.cy!, part.rx, part.ry, part.xAxisAngle,
					part.startAngle!, part.endAngle!, !part.clockwiseFlag
				)
				break

			case CurveType.Close:
				path.closePath()
				break
		}
	}
}
