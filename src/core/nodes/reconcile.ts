import {type EditRecord, EditType, getEditRecord} from 'lupos'
import {isLeaving} from '../../transitions/removal'
import type {PaintElement} from './element'
import type {PaintGroup} from './group'
import type {PaintNode} from './node'


/** The minimum number of moves needed to reorder the range in one operation. */
const MIN_BULK_MOVES = 32

/** The minimum fraction of a range that must move to justify copying the entire range. */
const MIN_BULK_FRACTION = 1 / 64


/** Skip edit record allocation for ordinary property updates. */
export function sameItems(previous: readonly unknown[], next: readonly unknown[]): boolean {
	return previous === next || previous.length === next.length && next.every((node, i) => node === previous[i])
}


/** Applies child edits using a snapshot of the original node order. */
export function reconcileNodes(
	parent: PaintGroup,
	previous: readonly PaintNode[],
	next: readonly PaintNode[],
	before: PaintNode | null
) {
	if (!previous.length) {
		for (let node of next) {
			parent.insertBefore(node, before)
		}
		return
	}

	let edits = getEditRecord(previous, next)

	// Remove obsolete children first so they cannot become placement anchors.
	for (let edit of edits) {
		if (edit.type !== EditType.Delete) {
			continue
		}

		let node = previous[edit.fromIndex]
		if (node.parent === parent) {
			parent.removeChild(node)
		}
	}

	placeNodes(parent, previous, next, before, edits)
}


/** Reorders the rows in place only when the permutation matches the current child nodes. */
export function reorderRows(
	parent: PaintGroup,
	previous: readonly PaintNode[],
	nodes: PaintNode[],
	before: PaintNode,
	edits: readonly EditRecord[]
): boolean {
	if (edits.length !== previous.length || edits.length !== nodes.length) {
		return false
	}

	let children = parent.childNodes
	let start = parent.$childIndex(before) - previous.length
	let moves = 0
	for (let edit of edits) {
		let node = nodes[edit.toIndex]
		if (!node || node !== previous[edit.fromIndex] || node.isComment()
			|| children[start + edit.fromIndex] !== node || isLeaving(node)
		) {
			return false
		}
		if (edit.type === EditType.Move) {
			moves++
		}
	}

	let threshold = Math.max(MIN_BULK_MOVES, nodes.length * MIN_BULK_FRACTION)
	if (moves >= threshold && canMoveTogether(parent, nodes)) {
		parent.$reorderRows(start, nodes, edits)
	}
	else {
		placeNodes(parent, previous, nodes, before, edits)
	}
	return true
}


/**
 * Returns whether the nodes can move as a group.
 * Markers and nodes changing scenes need individual callbacks.
 */
function canMoveTogether(parent: PaintGroup, nodes: PaintNode[]): nodes is PaintElement[] {
	let scene = parent.scene
	return !!scene && !parent.$detaching
		&& nodes.every(node => node.isElement() && node.scene === scene && !node.$detaching)
}


/** Places new and moved nodes at their final positions. */
function placeNodes(
	parent: PaintGroup,
	previous: readonly PaintNode[],
	next: readonly PaintNode[],
	before: PaintNode | null,
	edits: readonly EditRecord[]
) {
	for (let edit of edits) {
		if (edit.type === EditType.Delete) {
			continue
		}

		let node = next[edit.toIndex]
		if (edit.type !== EditType.Leave) {
			parent.insertBefore(node, previous[edit.insertIndex] ?? before)
		}
	}
}
