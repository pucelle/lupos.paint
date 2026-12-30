import {Box, MatrixLike} from 'ff-kit'
import {PaintDirty, PaintElement, type PaintGroup, PaintScene} from '../../core'
import {FitBounds} from './fit-bounds'


/** Calculates which area of the Canvas needs to be repainted after scene changes. */
export class PaintDamage {

	/** Use the same branch cache for repaint selection and subtree rejection. */
	private bounds = new FitBounds()

	/** Updates cached bounds on every draw and computes the damaged area only for partial draws. */
	update(scene: PaintScene, view?: MatrixLike, full = false): Box | null {
		if (full) {
			this.bounds.update(scene, view)
			return null
		}

		let area: Box | null = null
		let groups: PaintGroup[] | undefined

		/** Graphics supply both extents while their cache entry is being refreshed. */
		function include(box: Readonly<Box> | null | undefined) {
			if (box) {
				area = area ? area.unionSelf(box) : box.clone()
			}
		}

		for (let node of scene.removedNodes) {
			include(this.bounds.get(node))
		}

		// A child refresh can evict its ancestor's old extent. Collect those groups first.
		for (let [node, flags] of scene.dirtyNodes) {
			if (!(flags & (PaintDirty.Style | PaintDirty.Structure)) || !node.isGroup()) {
				continue
			}

			let moved = flags & PaintDirty.Structure && node.parent
				&& (scene.dirtyNodes.get(node.parent) ?? 0) & PaintDirty.Structure

			if (flags & PaintDirty.Style || moved) {
				include(this.bounds.get(node))
				groups ??= []
				groups.push(node)
			}
		}

		this.bounds.update(scene, view, include)

		if (groups) {
			for (let group of groups) {
				include(this.bounds.get(group))
			}
		}

		return area as Box | null
	}

	/** @internal Cached scene-space extent of the current subtree. */
	$getBounds(node: PaintElement): Readonly<Box> | null {
		return this.bounds.get(node)
	}

	/**
	 * Returns the group's visual bounds by block, excluding regions used only for pointer input.
	 * @internal
	 */
	$getBlocks(group: PaintGroup): (Box | null | undefined)[] | undefined {
		return this.bounds.getBlocks(group)
	}

	/** Reset after detachment or a change in the raster sampling scale. */
	clear() {
		this.bounds.clear()
	}
}
