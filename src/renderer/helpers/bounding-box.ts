import {Box, MatrixLike} from 'ff-kit'
import type {PaintElement, PaintGraphic} from '../../core'


/** Largest singular value of the linear transform, including rotation, reflection and shear. */
export function getRenderScale({a, b, c, d}: MatrixLike): number {
	return (Math.hypot(a + d, b - c) + Math.hypot(a - d, b + c)) / 2 || 1
}


/** Include strokes and conservative join extents when culling or computing redraw bounds. */
export function getGraphicBounds(node: PaintGraphic, view?: Readonly<MatrixLike>): Box | null {
	if (node.isPath() && node.isTapered()) {
		let transform = view ? node.worldTransform.preMultiply(view) : node.worldTransform
		let box = node.getRenderBounds(getRenderScale(transform))

		return box ? node.worldTransform.transformBox(box) : null
	}

	let box = node.paintedBox
	if (node.isShape() && node.stroke !== null && box) {
		let factor = node.isPath() && node.strokeLineJoin === 'miter' ? node.strokeMiterLimit : 1
		
		if (node.strokeLineCap === 'square') {
			factor = Math.max(factor, Math.SQRT2)
		}
		if (factor > 1) {
			box = box.expand(node.strokeWidth * (factor - 1) / 2)
		}
	}

	return box ? node.worldTransform.transformBox(box) : null
}


/** Returns the scene area available to explicit picking, including an unpainted stroke. */
export function getInteractionBounds(node: PaintGraphic): Box | null {
	let local = node.localBox
	if (!local) {
		return null
	}

	if (node.hitTestMode === 'stroke' && node.isShape()) {
		local = local.expand(node.strokeWidth * Math.max(2, node.strokeMiterLimit) / 2)
	}

	return node.worldTransform.transformBox(local)
}


/** Accumulate the drawn extent of live leaves without allocating a flattened render tree. */
export function getPaintedBounds(root: PaintElement, view?: Readonly<MatrixLike>): Box | null {
	let bounds: Box | null = null

	visitGraphics(root, graphic => {
		let box = graphic.worldVisible && graphic.worldOpacity > 0 ? getGraphicBounds(graphic, view) : null
		if (box) {
			bounds = bounds ? bounds.unionSelf(box) : box
		}
	})
	
	return bounds as Box | null
}


/** Walk element children, omitting comment anchors and detached resource trees. */
function visitGraphics(node: PaintElement, visit: (graphic: PaintGraphic) => void) {
	if (node.isGroup()) {
		for (let child of node.children) {
			visitGraphics(child, visit)
		}
	}
	else if (node.isGraphic()) {
		visit(node)
	}
}
