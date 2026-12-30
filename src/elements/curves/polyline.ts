import {PaintElementType} from '../../core/paint-types'
import {Box, Coord, Point} from 'ff-kit'
import {CurvePath} from '../../geometry'
import type {PaintSource} from '../shapes/shape'
import {GeneratedPath} from './generated-path'


/** Shared vertex list for open and closed chains of straight segments. */
export abstract class PointPath extends GeneratedPath {

	/** Whether to connect the last vertex back to the first. */
	private readonly closed: boolean

	/** Own a snapshot so callers can edit and reassign their original array. */
	private vertices: readonly Point[] = Object.freeze([])

	constructor(points: readonly Coord[], closed: boolean, fill: PaintSource, stroke: PaintSource) {
		super(fill, stroke)
		this.closed = closed
		this.points = points
	}

	/** Vertices in local coordinates. Equal replacements preserve the cached path. */
	get points(): readonly Readonly<Coord>[] {
		this.trackGeometry()
		return this.vertices
	}

	set points(value: readonly Coord[]) {
		if (this.vertices.length === value.length
			&& this.vertices.every(({x, y}, i) => x === value[i].x && y === value[i].y)) {
			return
		}

		this.vertices = Object.freeze(value.map(point => Object.freeze(Point.from(point))))
		this.invalidateSource()
	}

	/** Scan vertices without allocating segments or spreading large chains into function arguments. */
	protected override measure(): Box | null {
		if (!this.canMeasureSource) {
			return super.measure()
		}
		
		if (!this.hasSegments) {
			return null
		}

		let left = Infinity, top = Infinity
		let right = -Infinity, bottom = -Infinity

		for (let {x, y} of this.vertices) {
			left = Math.min(left, x)
			top = Math.min(top, y)
			right = Math.max(right, x)
			bottom = Math.max(bottom, y)
		}

		return new Box(left, top, right - left, bottom - top)
	}

	/** A closed chain needs a third vertex to form a polygon. */
	private get hasSegments(): boolean {
		return this.vertices.length >= (this.closed ? 3 : 2)
	}

	/** The geometry layer handles explicit and implicit closing edges. */
	protected override createSource(): CurvePath {
		if (!this.hasSegments) {
			return new CurvePath()
		}

		return CurvePath.fromPoints(this.vertices, this.closed)!
	}
}


/** An open chain of line segments. */
export class Polyline extends PointPath {

	static {
		this.defineElementType(PaintElementType.Polyline)
	}

	constructor(points: readonly Coord[] = [], stroke: PaintSource = 'black') {
		super(points, false, null, stroke)
	}
}
