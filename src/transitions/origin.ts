import {Coord, Direction, Matrix} from 'ff-kit'
import type {PaintElement} from '../core/nodes/element'


/** Resolve a local anchor once, after the target has its allocated bounds. */
export function aroundOrigin(
	el: PaintElement,
	origin: Direction | Readonly<Coord> = Direction.Center
): (matrix: Matrix) => Matrix {
	let point = origin instanceof Direction ? el.localBox?.anchorPointAt(origin) : origin
	let {x, y} = point ?? {x: 0, y: 0}
	return (matrix: Matrix) => Matrix.i().translateSelf(-x, -y).preMultiplySelf(matrix).translateSelf(x, y)
}
