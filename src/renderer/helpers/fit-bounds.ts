import {Box, Matrix, type MatrixLike} from 'ff-kit'
import {PaintDirty, PaintElement, PaintGraphic, PaintScene, type PaintGroup} from '../../core'
import {ChildBlocks, MIN_BLOCK_CHILDREN, unionBlocks} from '../../core/nodes/child-blocks'
import {getGraphicBounds} from './bounding-box'
import type {PaintDamage} from './damage'
import {isTapered} from './shape'


/**
 * Represents cached bounds for consecutive groups of children.
 * A structural edit invalidates the array's indices.
 */
export type BoundsBlocks = (Box | null | undefined)[]

/** Include the previous and next painted regions in a partial redraw. */
type IncludeDamage = (box: Readonly<Box> | null | undefined) => void


/** Help to compute and cache the whole scene bounding box. */
export class FitBounds {

	/** The painted bounds used as a starting point for computing interaction bounds. */
	private painted?: PaintDamage

	/** The tapered paths whose scene bounds can change when the camera zooms. */
	private sampled = new Set<PaintGraphic>()

	constructor(painted?: PaintDamage) {
		this.painted = painted
	}

	/** A null entry represents a measured, empty subtree. */
	private boxes = new WeakMap<PaintElement, Box | null>()

	/** Undefined blocks need recomputing, null blocks have no extent. */
	private blocks = new WeakMap<PaintGroup, ChildBlocks<Box | null>>()

	/** ChildBlocks validates this hint against the current sibling order. */
	private recentBlock = 0

	/** Called after all child bounds in a refreshed range are current. */
	onBlockChange?: (blocks: BoundsBlocks, start: number, end: number) => void

	/** Raster targets supply a sampling transform and reserve room for glyph overhang. */
	private view?: MatrixLike

	/** Whether the outer extent changed in the latest presentation. */
	changed = false

	/** Invalidate just the affected ancestor chains, skipping color-only edits. */
	update(scene: PaintScene, view?: MatrixLike, include?: IncludeDamage): Box | null {
		let last = this.view
		this.view = view

		let before = this.boxes.get(scene.root)
		if (before !== undefined) {
			for (let node of scene.removedNodes) {
				if (node.isGraphic()) {
					this.sampled.delete(node)
				}

				if (node.isGroup()) {
					this.blocks.delete(node)
				}

				this.boxes.delete(node)
			}

			if (last && view && !Matrix.sameLinearPart(last, view)) {
				for (let node of this.sampled) {
					if (!scene.dirtyNodes.has(node)) {
						this.refresh(node, include)
					}
				}
			}

			for (let [node, flags] of scene.dirtyNodes) {
				if (node.isGraphic()) {
					this.refresh(node, include)
				}
				else if (this.painted || flags & PaintDirty.Structure) {
					if (flags & PaintDirty.Structure && node.isGroup()) {
						this.blocks.delete(node)
					}

					this.boxes.delete(node)
					this.invalidateParents(node)
				}
			}
		}

		let after = this.collect(scene.root)

		if (before === undefined) {
			include?.(after)
		}

		this.changed = before && after ? !before.equals(after) : before !== after

		return after
	}

	/** Updates a graphic's bounds and invalidates ancestor bounds only when the extent changes. */
	private refresh(node: PaintGraphic, include?: IncludeDamage) {
		let old = this.boxes.get(node)
		let box = this.measure(node)

		include?.(old)

		if (box ? old && old.equals(box) : old === box) {
			return
		}

		include?.(box)

		this.boxes.set(node, box)
		this.invalidateParents(node)
	}

	/** Stop at the first ancestor already invalidated by a sibling. */
	private invalidateParents(node: PaintElement) {
		for (let parent = node.parent; parent; parent = parent.parent) {
			let blocks = this.blocks.get(parent)
			if (blocks) {
				this.recentBlock = blocks.invalidateChild(parent.children, node, this.recentBlock)
			}

			if (!this.boxes.delete(parent)) {
				break
			}

			node = parent
		}
	}

	/** Fitting uses a stable scale. Raster bounds also cover text beyond the layout box. */
	private measure(node: PaintGraphic): Readonly<Box> | null {
		if (this.view && node.isPath()) {
			if (isTapered(node)) {
				this.sampled.add(node)
			}
			else {
				this.sampled.delete(node)
			}
		}

		if (!node.worldVisible || node.worldOpacity <= 0) {
			return null
		}

		if (this.painted) {
			let visual = this.painted.$getBounds(node)
			let local = node.localBox

			if (!local) {
				return visual ?? null
			}

			if (node.hitTestMode === 'stroke' && node.isShape()) {
				local = local.expand(node.strokeWidth * Math.max(2, node.strokeMiterLimit) / 2)
			}

			let area = node.worldTransform.transformBox(local)

			return visual ? area.unionSelf(visual) : area
		}

		let box = getGraphicBounds(node, this.view)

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
	get(node: PaintElement): Box | null {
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

		box = this.painted && node.hitTestMode === 'bounds' && node.layoutBox
			? node.worldTransform.transformBox(node.layoutBox)
			: null
			
		if (node.isGroup()) {
			let children = node.children
			if (children.length >= MIN_BLOCK_CHILDREN) {
				box = this.collectBlocks(node, children, box)
			}
			else {
				box = this.collectRange(children, 0, children.length, box)
			}
		}
		else if (node.isGraphic()) {
			box = this.measure(node)
		}

		this.boxes.set(node, box)
		return box
	}

	/** Recomputes changed blocks and combines their bounds into the group's extent. */
	private collectBlocks(group: PaintGroup, children: readonly PaintElement[], box: Box | null): Box | null {
		let blocks = this.blocks.get(group)
		if (!blocks) {
			blocks = new ChildBlocks<Box | null>(children.length)
			this.blocks.set(group, blocks)
		}

		let ranges = blocks.update((start, end) => {
			let extent = this.collectRange(children, start, end, null)
			this.onBlockChange?.(blocks.values, start, end)
			return extent
		})

		return unionBlocks(ranges, box)
	}

	/** Returns the combined bounds of a child range without modifying the cached child boxes. */
	private collectRange(children: readonly PaintElement[], start: number, end: number, box: Box | null): Box | null {
		for (let i = start; i < end; i++) {
			let extent = this.collect(children[i])
			if (extent) {
				box = box ? box.unionSelf(extent) : extent.clone()
			}
		}
		
		return box
	}

	/**
	 * Returns cached block bounds,
	 * or `undefined` when pending structural edits require the live child order.
	 */
	getBlocks(group: PaintGroup): (Box | null | undefined)[] | undefined {
		let blocks = this.blocks.get(group)
		return blocks && !(group.dirty & PaintDirty.Structure) ? blocks.values : undefined
	}

	/** Discard cached bounds after detachment or an interrupted frame. */
	clear() {
		this.changed = false
		this.view = undefined
		this.sampled.clear()
		this.blocks = new WeakMap()
		this.boxes = new WeakMap()
	}
}
