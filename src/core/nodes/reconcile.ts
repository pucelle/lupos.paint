import {type EditRecord, EditType, getEditRecord} from 'lupos'
import type {PaintGroup} from './group'
import type {PaintNode} from './node'


/** Skip edit record allocation for ordinary property updates. */
export function sameItems(previous: readonly unknown[], next: readonly unknown[]) {
	return previous === next || previous.length === next.length && next.every((node, i) => node === previous[i])
}


/** Applies child edits using a snapshot of the original node order. */
export function reconcileNodes(
	parent: PaintGroup,
	previous: readonly PaintNode[],
	next: readonly PaintNode[],
	before: PaintNode | null
) {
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


/** Places new and moved nodes at their final positions. */
export function placeNodes(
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
