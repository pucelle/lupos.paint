import {PaintElementType} from '../../core/paint-types'
import type {Coord} from 'ff-kit'
import type {PaintSource} from '../shapes/shape'
import {PointPath} from './polyline'


/** A closed chain of at least three vertices. */
export class Polygon extends PointPath {

	static {
		this.defineElementType(PaintElementType.Polygon)
	}

	constructor(points: readonly Coord[] = [], fill: PaintSource = 'black') {
		super(points, true, fill, null)
	}
}
