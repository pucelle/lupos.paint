import {Box, MatrixLike} from 'ff-kit'
import {PaintDirty, PaintElement, PaintScene} from '../../core'
import {FitBounds} from './fit-bounds'


/** Per-target bounds covering the last and next presentation, including offscreen leaves. */
export class PaintDamage {

	/** Use the same branch cache for repaint selection and subtree rejection. */
	private bounds = new FitBounds()

	/** Union both extents of changed graphics, group effects and moves. */
	update(scene: PaintScene, view?: MatrixLike) {
		let area: Box | null = null
		let changed: PaintElement[] = []

		let add = (node: PaintElement) => {
			let box = this.bounds.get(node)
			if (box) {
				area = area ? area.unionSelf(box) : box.clone()
			}
		}

		for (let node of scene.removedNodes) {
			add(node)
		}

		for (let [node, flags] of scene.dirtyNodes) {
			
			// Changes to a child list alone need not damage the entire parent.
			let moved = flags & PaintDirty.Structure && node.parent
				&& (scene.dirtyNodes.get(node.parent) ?? 0) & PaintDirty.Structure

			if (node.isGraphic() || flags & PaintDirty.Style || moved) {
				add(node)
				changed.push(node)
			}
		}

		this.bounds.update(scene, view)
		for (let node of changed) {
			add(node)
		}

		return area as Box | null
	}

	/** @internal Cached scene-space extent of the current subtree. */
	$getBounds(node: PaintElement): Readonly<Box> | null {
		return this.bounds.get(node)
	}

	/** Reset after detachment or a change in the raster sampling scale. */
	clear() {
		this.bounds.clear()
	}
}
