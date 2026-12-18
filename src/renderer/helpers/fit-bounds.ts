import {Box, MatrixLike} from 'ff-kit'
import {PaintDirty, PaintElement, PaintGraphic, PaintScene} from '../../core'
import {getGraphicBounds} from './bounding-box'


/** Cache scene-space subtree extents for fitting or raster damage, including offscreen graphics. */
export class FitBounds {

	/** Optional hit-only extents never affect exports or raster damage. */
	private interaction: boolean

	constructor(interaction = false) {
		this.interaction = interaction
	}

	/** A null entry represents a measured, empty subtree. */
	private boxes = new WeakMap<PaintElement, Box | null>()

	/** Raster targets supply a sampling transform and reserve room for glyph overhang. */
	private view?: MatrixLike

	/** Whether the outer extent changed in the latest presentation. */
	changed = false

	/** Invalidate just the affected ancestor chains, skipping color-only edits. */
	update(scene: PaintScene, view?: MatrixLike) {
		// Panning leaves scene-space extents intact. Zooming can change sampled outlines.
		let last = this.view
		if (last && view && (last.a !== view.a || last.b !== view.b || last.c !== view.c || last.d !== view.d)) {
			this.clear()
		}

		this.view = view

		let before = this.boxes.get(scene.root)
		if (before !== undefined) {
			for (let [node, flags] of scene.dirtyNodes) {
				if (node.isGraphic()) {
					let old = this.boxes.get(node)
					let box = this.measure(node)
					
					if (box ? old && old.equals(box) : old === box) {
						continue
					}

					this.boxes.set(node, box)
				}
				else if (this.interaction || flags & PaintDirty.Structure) {
					this.boxes.delete(node)
				}
				else {
					continue
				}

				// Stop at the first ancestor already invalidated by a sibling.
				for (let parent = node.parent; parent; parent = parent.parent) {
					if (!this.boxes.delete(parent)) {
						break
					}
				}
			}
		}

		let after = this.collect(scene.root)
		this.changed = before && after ? !before.equals(after) : before !== after

		return after
	}

	/** Fitting uses a stable scale. Raster bounds also cover text beyond the layout box. */
	private measure(node: PaintGraphic) {
		if (!node.worldVisible || node.worldOpacity <= 0) {
			return null
		}

		let box = getGraphicBounds(node, this.view)
		if (this.interaction && node.localBox) {
			let local = node.localBox

			if (node.hitTestMode === 'stroke' && node.isShape()) {
				local = local.expand(node.strokeWidth * Math.max(2, node.strokeMiterLimit) / 2)
			}

			let area = node.worldTransform.transformBox(local)
			box = box ? box.unionSelf(area) : area
		}
		
		if (this.view && node.isTextBlock()) {
			for (let line of node.lines) {
				for (let run of line.runs) {
					let extent = new Box(run.x, line.y - run.ascent, run.width, run.ascent + run.descent)
					let ink = node.worldTransform.transformBox(extent.expand(run.fontSize))
					box = box ? box.unionSelf(ink) : ink
				}
			}
		}

		return box
	}

	/** Last measured extent, including former positions of removed elements. */
	get(node: PaintElement) {
		return this.boxes.get(node) ?? null
	}

	/** Measure a detached snapshot or resource without visiting unrelated siblings. */
	subtree(root: PaintElement, view: MatrixLike) {
		this.view = view
		this.collect(root)
	}

	/** Visit only branches without a valid cached union. */
	private collect(node: PaintElement): Box | null {
		let box = this.boxes.get(node)
		if (box !== undefined) {
			return box
		}

		box = this.interaction && node.hitTestMode === 'bounds' && node.layoutBox
			? node.worldTransform.transformBox(node.layoutBox)
			: null
			
		if (node.isGroup()) {
			for (let child of node.children) {
				let extent = this.collect(child)
				if (extent) {
					box = box ? box.unionSelf(extent) : extent.clone()
				}
			}
		}
		else if (node.isGraphic()) {
			box = this.measure(node)
		}

		this.boxes.set(node, box)
		return box
	}

	/** Discard cached bounds after detachment or an interrupted frame. */
	clear() {
		this.changed = false
		this.view = undefined
		this.boxes = new WeakMap()
	}
}
