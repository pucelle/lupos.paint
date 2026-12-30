import {PairKeysMap, ValueListUtils, type Box, type Point} from 'ff-kit'
import type {PaintElement} from '../../../core'
import type {FitBounds} from '../../helpers/fit-bounds'


/** The cell size in scene units. Viewport changes leave cell membership unchanged. */
const CELL_SIZE = 32

/** The maximum number of cells a child can occupy. */
const MAX_CELLS_PER_CHILD = 16
const MAX_AVERAGE_CELLS = 4
const MAX_CELL_CHILDREN = 128


/** Represents a spatial index that narrows point queries to nearby children of a group. */
export class HitGrid {

	/** The group's children in paint order, valid until the next structural edit. */
	private children: readonly PaintElement[]

	/** The interaction bounds of the children, including explicit hit areas. */
	private bounds: FitBounds

	/**
	 * The cached bounds of each child.
	 * Geometry changes replace boxes so their identities reveal changes.
	 */
	private boxes: (Box | null)[] = []

	/**
	 * The child indices in each cell in ascending paint order.
	 * Shared edges belong to both cells.
	 */
	private cells = new PairKeysMap<number, number, number[]>()

	/** The total number of child indices stored across all cells. */
	private entries = 0

	constructor(children: readonly PaintElement[], bounds: FitBounds) {
		this.children = children
		this.bounds = bounds
	}

	/**
	 * Updates the grid for a range of children.
	 * Returns `false` if the group exceeds the indexing limits.
	 */
	update(start: number, end: number): boolean {
		for (let i = start; i < end; i++) {
			let before = this.boxes[i]
			let after = this.bounds.get(this.children[i])
			if (before === after) {
				continue
			}

			if (before) {
				this.changeCells(i, before, false)
			}
			if (after && !this.changeCells(i, after, true)) {
				return false
			}
			this.boxes[i] = after
		}

		return true
	}

	/**
	 * Updates a child's cells.
	 * Returns `false` for invalid bounds, excessive overlap, or excessive coverage.
	 */
	private changeCells(index: number, box: Box, adding: boolean): boolean {
		let left = cell(box.x)
		let top = cell(box.y)
		let right = cell(box.right)
		let bottom = cell(box.bottom)

		if (left > right || top > bottom
			|| !Number.isSafeInteger(left) || !Number.isSafeInteger(right)
			|| !Number.isSafeInteger(top) || !Number.isSafeInteger(bottom)
		) {
			return false
		}

		let size = (right - left + 1) * (bottom - top + 1)
		this.entries += adding ? size : -size

		if (size > MAX_CELLS_PER_CHILD || this.entries > this.children.length * MAX_AVERAGE_CELLS) {
			return false
		}

		for (let x = left; x <= right; x++) {
			for (let y = top; y <= bottom; y++) {
				if (adding) {
					if (!this.insert(x, y, index)) {
						return false
					}
				}
				else {
					this.remove(x, y, index)
				}
			}
		}

		return true
	}

	/** Inserts a child index in paint order, including when a child moves into an occupied cell. */
	private insert(x: number, y: number, index: number): boolean {
		let indices = this.cells.get(x, y)
		if (!indices) {
			this.cells.set(x, y, [index])
		}
		else if (indices.length >= MAX_CELL_CHILDREN) {
			return false
		}
		else if (indices[indices.length - 1] < index) {
			indices.push(index)
		}
		else {
			ValueListUtils.binaryInsert(indices, index)
		}
		
		return true
	}

	/** Removes a child index and releases the cell if it becomes empty. */
	private remove(x: number, y: number, index: number) {
		let indices = this.cells.get(x, y)!
		if (indices.length === 1) {
			this.cells.delete(x, y)
		}
		else {
			indices.splice(ValueListUtils.binaryFindIndex(indices, index), 1)
		}
	}

	/** Returns the candidate indices in the point's cell, or `undefined` if the cell is empty. */
	at(point: Point): number[] | undefined {
		return this.cells.get(cell(point.x), cell(point.y))
	}
}


/** Returns the cell index for a scene coordinate, rounding toward negative infinity. */
function cell(value: number): number {
	return Math.floor(value / CELL_SIZE)
}
