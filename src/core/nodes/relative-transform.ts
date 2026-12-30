import {trackGet, trackGetOne} from 'lupos'
import {Box, Matrix} from 'ff-kit'
import type {PaintElement} from './element'
import {NotificationKey} from '../notification-keys'


/** Committed world matrices are replaced, never mutated, when placement changes. */
const inverses = new WeakMap<Readonly<Matrix>, Matrix | null>()


/** Return an independent matrix or transform the supplied local bounds directly. */
export function relativeTransform(element: PaintElement, other: PaintElement, target?: boolean): Matrix | null
export function relativeTransform(element: PaintElement, other: PaintElement, target: boolean, box: Readonly<Box>): Box | null
export function relativeTransform(
	element: PaintElement,
	other: PaintElement,
	target = false,
	box?: Readonly<Box>
): Box | Matrix | null {
	if (other === element) {
		return box ? box.clone() : Matrix.i()
	}

	trackGetOne(element, NotificationKey.Scene)
	trackGetOne(other, NotificationKey.Scene)

	let scene = element.scene
	if (scene !== other.scene) {
		return null
	}

	let matrix: Matrix | null
	if (scene) {
		let to = target ? other.targetWorldTransform : other.worldTransform
		let from = target ? element.targetWorldTransform : element.worldTransform

		if (isTranslation(to)) {
			let x = from.e - to.e
			let y = from.f - to.f

			if (box && isTranslation(from) && box.width >= 0 && box.height >= 0) {
				return new Box(box.x + x, box.y + y, box.width, box.height)
			}

			if (box && to.e === 0 && to.f === 0) {
				return from.transformBox(box)
			}

			matrix = new Matrix(from.a, from.b, from.c, from.d, x, y)
		}
		else {
			let inverse = inverses.get(to)
			if (inverse === undefined) {
				inverse = to.tryInverse()
				inverses.set(to, inverse)
			}

			matrix = inverse?.multiply(from) ?? null
		}
	}
	else {

		// Detached subtrees have no scene to refresh their world transforms.
		let from = detachedTransform(element, target)
		let to = detachedTransform(other, target)

		matrix = from.root === to.root
			? to.matrix.tryInverse()?.multiplySelf(from.matrix) ?? null
			: null
	}

	return matrix && box ? matrix.transformBox(box) : matrix
}


/** An identity linear part allows subtraction in scene coordinates. */
export function isTranslation(matrix: Readonly<Matrix>): boolean {
	return matrix.a === 1 && matrix.d === 1 && matrix.b === 0 && matrix.c === 0
}


/** Compose placement up to, but excluding, the detached root. */
function detachedTransform(root: PaintElement, target: boolean): {root: PaintElement; matrix: Matrix} {
	let matrix = Matrix.i()

	for (let parent = root.parent; parent; parent = root.parent) {
		trackGet(
			root,
			NotificationKey.Parent,
			NotificationKey.Transform,
			NotificationKey.Layout,
			NotificationKey.LayoutOffset
		)

		matrix.preMultiplySelf(root.$placedTransform(target))
		root = parent
	}

	// Joining two detached trees changes the root's parent without changing either scene.
	trackGetOne(root, NotificationKey.Parent)

	return {root, matrix}
}
