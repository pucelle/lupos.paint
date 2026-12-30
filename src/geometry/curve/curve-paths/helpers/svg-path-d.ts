import type {CurvePathGroup} from '../curve-path-group'
import {CubicBezierCurve, QuadraticBezierCurve} from '../../curves'
import {type Coord, MathUtils, NumberUtils} from 'ff-kit'
import {CurveData, CurveType} from '../../types'


/** Represents an SVG path command and its numeric parameters. */
interface SVGPathDItem {
	command: string
	values: number[]
}


/** The number of parameters for one segment of each supported SVG command. */
const PARAMETER_COUNTS: Readonly<Record<string, number>> = {
	M: 2,
	L: 2,
	H: 1,
	V: 1,
	C: 6,
	S: 4,
	Q: 4,
	T: 2,
	A: 7,
	Z: 0,
}


/** Parses SVG path data in order, starting a new subpath at each move. */
export function parseSVGPathD(d: string, group: CurvePathGroup) {
	for (let {command, values} of readCommands(d)) {
		let kind = command.toUpperCase()
		if (values.length !== PARAMETER_COUNTS[kind]) {
			throw new Error('Invalid SVG path command or parameter count: ' + command)
		}

		if (kind === 'M') {
			if (command === 'm') {
				throw new Error('Relative moves are unsupported.')
			}
			group.moveTo(values[0], values[1])
			continue
		}

		let path = group.curvePaths.at(-1)
		if (!path) {
			throw new Error('Expected an initial SVG move.')
		}
		if (path.closed) {
			group.moveTo(path.startPoint.x, path.startPoint.y)
		}

		drawSegment(group, kind, command !== kind, values)
	}
}


/** Draws one segment, resolving relative coordinates before reflecting smooth control points. */
function drawSegment(group: CurvePathGroup, kind: string, relative: boolean, values: number[]) {
	let {x, y} = group.endPoint
	let dx = relative ? x : 0
	let dy = relative ? y : 0
	let [a, b, c, d, e, f, g] = values

	switch (kind) {
		case 'L':
			group.lineTo(dx + a, dy + b)
			break

		case 'H':
			group.hLineTo(dx + a)
			break

		case 'V':
			group.vLineTo(dy + a)
			break

		case 'C':
			group.cubicBezierTo(dx + e, dy + f, dx + a, dy + b, dx + c, dy + d)
			break

		case 'S': {
			let control = reflectControl(group, kind)
			group.cubicBezierTo(dx + c, dy + d, control.x, control.y, dx + a, dy + b)
			break
		}

		case 'Q':
			group.quadraticBezierTo(dx + c, dy + d, dx + a, dy + b)
			break

		case 'T': {
			let control = reflectControl(group, kind)
			group.quadraticBezierTo(dx + a, dy + b, control.x, control.y)
			break
		}

		case 'A':
			if (a === b) {
				group.arcTo(dx + f, dy + g, a, d as 0 | 1, e as 0 | 1)
			}
			else {
				group.ellipseTo(dx + f, dy + g, a, b, MathUtils.degreeToRadians(c), d as 0 | 1, e as 0 | 1)
			}
			break

		case 'Z':
			group.closePath()
			break
	}
}


/** Returns the previous segment's last control point reflected across the shared endpoint. */
function reflectControl(group: CurvePathGroup, kind: 'S' | 'T'): Coord {
	let previous = group.curvePaths.at(-1)?.curves.at(-1)
	
	let control = kind === 'S' && previous instanceof CubicBezierCurve ? previous.controlPoint2
		: kind === 'T' && previous instanceof QuadraticBezierCurve ? previous.controlPoint
		: null

	if (!control) {
		throw new Error('Expected a matching curve before ' + kind)
	}

	let {x, y} = group.endPoint
	return {x: 2 * x - control.x, y: 2 * y - control.y}
}


/** Yields SVG commands and their parameters, preserving signs within exponents. */
function *readCommands(d: string): Iterable<SVGPathDItem> {
	let re = /[a-zA-Z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g
	let match: RegExpExecArray | null = null
	let item: SVGPathDItem | null = null

	while (match = re.exec(d)) {
		let chars = match[0]

		if (/^[a-zA-Z]/.test(chars)) {
			if (item) {
				yield item
			}

			item = {command: chars, values: []}
		}
		else if (item) {
			item.values.push(Number(chars))
		}
	}

	if (item) {
		yield item
	}
}



/** Make svg <path> "d" attribute. */
export function makeSVGPathD(curveData: Readonly<CurveData[]>): string {
	let d = ''

	for (let piece of curveData) {
		d += makeSVGPathPiece(piece)
	}

	return d
}


/** Use the same coordinate precision for direct lines and retained paths. */
export function svgPoint(x: number, y: number): string {
	return NumberUtils.toDecimal(x, 4) + ' ' + NumberUtils.toDecimal(y, 4)
}


/** Serializes an absolute command in SVG parameter order. */
function makeSVGPathPiece(piece: CurveData): string {
	if (piece.type === CurveType.MoveTo) {
		return 'M' + svgPoint(piece.x, piece.y)
	}
	else if (piece.type === CurveType.ArcTo) {
		let {r, largeArcFlag, clockwiseFlag} = piece
		let x = NumberUtils.toDecimal(piece.x, 4)
		let y = NumberUtils.toDecimal(piece.y, 4)

		return `A${r} ${r} 0 ${largeArcFlag} ${clockwiseFlag} ${x} ${y}`
	}
	else if (piece.type === CurveType.EllipseTo) {
		let {rx, ry, largeArcFlag, clockwiseFlag} = piece
		let x = NumberUtils.toDecimal(piece.x, 4)
		let y = NumberUtils.toDecimal(piece.y, 4)

		let angle = MathUtils.radiansToDegree(piece.xAxisAngle)

		return `A${rx} ${ry} ${angle} ${largeArcFlag} ${clockwiseFlag} ${x} ${y}`
	}
	else if (piece.type === CurveType.CubicBezierTo) {
		let cx1 = NumberUtils.toDecimal(piece.cx1, 4)
		let cy1 = NumberUtils.toDecimal(piece.cy1, 4)
		let cx2 = NumberUtils.toDecimal(piece.cx2, 4)
		let cy2 = NumberUtils.toDecimal(piece.cy2, 4)
		let x = NumberUtils.toDecimal(piece.x, 4)
		let y = NumberUtils.toDecimal(piece.y, 4)

		return `C${cx1} ${cy1} ${cx2} ${cy2} ${x} ${y}`
	}
	else if (piece.type === CurveType.LineTo) {
		return 'L' + svgPoint(piece.x, piece.y)
	}
	else if (piece.type === CurveType.QuadraticBezierTo) {
		let cx = NumberUtils.toDecimal(piece.cx, 4)
		let cy = NumberUtils.toDecimal(piece.cy, 4)
		let x = NumberUtils.toDecimal(piece.x, 4)
		let y = NumberUtils.toDecimal(piece.y, 4)

		return `Q${cx} ${cy} ${x} ${y}`
	}
	else {
		return `Z`
	}
}
