import {Box, MatrixLike} from 'ff-kit'
import {PaintDirty, PaintElement, PaintGraphic, PaintScene} from '../../core'
import {Path, Shape} from '../../elements'


/** Largest singular value of the linear transform, including rotation, reflection and shear. */
export function getRenderScale({a, b, c, d}: MatrixLike) {
	return (Math.hypot(a + d, b - c) + Math.hypot(a - d, b + c)) / 2 || 1
}


/** Include strokes and conservative join extents when culling or computing redraw bounds. */
export function getGraphicBounds(node: PaintGraphic, view?: Readonly<MatrixLike>) {
	if (node instanceof Path && node.reshape?.gradientStroking) {
		let transform = view ? node.worldTransform.preMultiply(view) : node.worldTransform
		let box = node.getRenderBounds(getRenderScale(transform))

		return box ? node.worldTransform.transformBox(box) : null
	}

	let box = node.paintedBox
	if (node instanceof Shape && node.stroke !== null && box) {
		let factor = node instanceof Path && node.strokeLineJoin === 'miter' ? node.strokeMiterLimit : 1
		if (node.strokeLineCap === 'square') {
			factor = Math.max(factor, Math.SQRT2)
		}
		if (factor > 1) {
			box = box.expand(node.strokeWidth * (factor - 1) / 2)
		}
	}

	return box ? node.worldTransform.transformBox(box) : null
}


/** Accumulate the drawn extent of live leaves without allocating a flattened render tree. */
export function getPaintedBounds(root: PaintElement, view?: Readonly<MatrixLike>) {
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
	else if (node instanceof PaintGraphic) {
		visit(node)
	}
}


/** Per-target partial redraw bounds. Call once per presentation, including the initial full draw. */
export class PaintDamage {

	/** A removal needs the last painted position even after detachment or reparenting. */
	private previous = new WeakMap<PaintGraphic, Box>()

	/** Union both extents of changed graphics, including group effects and moves. */
	update(scene: PaintScene) {
		let bounds: Box | null = null
		let visited = new Set<PaintElement>()
		let add = (box: Box) => {
			bounds = bounds ? bounds.unionSelf(box) : box.clone()
		}

		let collect = (graphic: PaintElement) => {
			if (visited.has(graphic)) {
				return
			}

			visited.add(graphic)
			if (graphic.isGroup()) {
				for (let child of graphic.children) {
					collect(child)
				}
				return
			}
			if (!(graphic instanceof PaintGraphic)) {
				return
			}

			let before = this.previous.get(graphic)
			if (before) {
				add(before)
			}

			let after = graphic.scene === scene && graphic.worldVisible && graphic.worldOpacity > 0
				? getGraphicBounds(graphic)
				: null

			if (after) {
				this.previous.set(graphic, after)
				add(after)
			}
			else {
				this.previous.delete(graphic)
			}
		}

		for (let node of scene.removedNodes) {
			if (node instanceof PaintGraphic) {
				collect(node)
			}
		}

		for (let [node, flags] of scene.dirtyNodes) {
			// A changed child list dirties its parent too. Only a moved group affects its entire subtree.
			let moved = flags & PaintDirty.Structure && node.parent
				&& (scene.dirtyNodes.get(node.parent) ?? 0) & PaintDirty.Structure
			if (node instanceof PaintGraphic || flags & PaintDirty.Style || moved) {
				collect(node)
			}
		}

		return bounds as Box | null
	}

	/** Forget the target's last presentation. */
	clear() {
		this.previous = new WeakMap()
	}
}
