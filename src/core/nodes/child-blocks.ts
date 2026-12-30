import {type Box, ListUtils} from 'ff-kit'
import type {PaintElement} from './element'
import {PaintNode} from './node'


/**
 * The number of consecutive children per block.
 * Consecutive ranges preserve drawing and reverse picking order.
 */
export const CHILD_BLOCK_SIZE = 32

/** The minimum child count for caching bounds by block. Shorter lists use a linear scan. */
export const MIN_BLOCK_CHILDREN = 256


/** Rebuild sequentially only when both the changed range and write volume are dense. */
const DENSE_COVERAGE = 7 / 8
const DENSE_WRITES = 1 / 4


/** Only children invalidated in a wide list need an entry. Removed children can be collected. */
const ELEMENT_INDICES = new WeakMap<PaintElement, number>()


/** Validate the cached position against the live element list after moves and template edits. */
export function childBlockIndex(children: readonly PaintElement[], child: PaintElement): number {
	let index = ELEMENT_INDICES.get(child)
	if (index === undefined || children[index] !== child) {
		index = ListUtils.binaryFindLowerInsertIndex(children, child, PaintNode.compareTreeOrder)
		ELEMENT_INDICES.set(child, index)
	}

	return Math.floor(index / CHILD_BLOCK_SIZE)
}


/** Represents the cached bounds of consecutive, fixed-size groups of children. */
export class ChildBlocks<T> {

	/** The bounds of each block. A value of `undefined` marks a block for recomputation. */
	readonly values: (T | undefined)[]

	/** The total number of children, including any partial final block. */
	private count: number

	/** Initial construction and dense edits both use a sequential rebuild. */
	private rebuild = true

	/** Count distinct ranges separately from repeated edits inside a single range. */
	private dirty = 0
	private writes = 0

	constructor(count: number) {
		this.count = count
		this.values = new Array(Math.ceil(count / CHILD_BLOCK_SIZE))
	}

	/** Returns the cached bounds for the block containing `start`, or `undefined` if stale. */
	getCached(start: number): T | undefined {
		return this.rebuild ? undefined : this.values[Math.floor(start / CHILD_BLOCK_SIZE)]
	}

	/** Stop looking up sibling positions once a sequential rebuild is cheaper. */
	invalidateChild<U>(
		children: readonly PaintElement[],
		child: PaintElement,
		hint = 0,
		companion?: ChildBlocks<U>
	): number {
		if (this.rebuild && (!companion || companion.rebuild)) {
			return hint
		}

		// Live sibling keys validate the hint across moves, comments and key redistribution.
		let start = hint * CHILD_BLOCK_SIZE
		let end = Math.min(start + CHILD_BLOCK_SIZE, children.length) - 1
		let order = child.$siblingOrder

		if (start > end || order < children[start].$siblingOrder || order > children[end].$siblingOrder) {
			hint = childBlockIndex(children, child)
		}

		if (!this.rebuild) {
			this.recordWrite(hint)
		}

		if (companion && !companion.rebuild) {
			companion.recordWrite(hint)
		}

		return hint
	}

	/** Natural and placed blocks share the index, but track rebuild thresholds independently. */
	private recordWrite(index: number) {
		this.invalidate(index)
		this.writes++

		this.rebuild = this.dirty >= this.values.length * DENSE_COVERAGE
			&& this.writes >= this.count * DENSE_WRITES
	}

	/** A reorder affects only ranges intersecting the inclusive span of the move. */
	invalidateRange(from: number, to: number) {
		let first = Math.floor(Math.min(from, to) / CHILD_BLOCK_SIZE)
		let last = Math.floor(Math.max(from, to) / CHILD_BLOCK_SIZE)

		if (last - first + 1 >= this.values.length * DENSE_COVERAGE) {
			this.rebuild = true
		}
		else if (!this.rebuild) {
			for (let i = first; i <= last; i++) {
				this.invalidate(i)
			}
		}
	}

	/** Marks a block as dirty once, even when several children change. */
	invalidate(index: number) {
		if (this.values[index] !== undefined) {
			this.dirty++
			this.values[index] = undefined
		}
	}

	/** Refreshes dirty blocks and returns all cached bounds in sibling order. */
	update(measure: (start: number, end: number) => T): readonly (T | undefined)[] {
		for (let i = 0; i < this.values.length; i++) {
			if (this.rebuild || this.values[i] === undefined) {
				let start = i * CHILD_BLOCK_SIZE
				this.values[i] = measure(start, Math.min(start + CHILD_BLOCK_SIZE, this.count))
			}
		}

		this.rebuild = false
		this.writes = this.dirty = 0
		return this.values
	}
}


/** Combines the block bounds without mutating any cached box. */
export function unionBlocks(blocks: readonly (Box | null | undefined)[], box: Box | null = null): Box | null {
	for (let i = 0; i < blocks.length; i++) {
		let extent = blocks[i]
		if (extent) {
			box = box ? box.unionSelf(extent) : extent.clone()
		}
	}
	
	return box
}
