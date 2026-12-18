import {isLeaving, removePaintNode, resumePaintNode} from './removal'
import {EditType, getEditRecord} from 'lupos'
import {PaintComment} from '../core/nodes/comment'
import type {PaintGroup} from '../core/nodes/group'
import type {PaintNode} from '../core/nodes/node'


/** A queued block owns siblings immediately before its nonvisual marker. */
export class PaintRangeMarker extends PaintComment {

	/** Logical members follow the marker when an outer template moves or disconnects. */
	readonly range = new PaintSlotRange(null, this)
}


/** Expand independently updated ranges only at the owning group's mutation boundary. */
export function physicalNodes(nodes: readonly PaintNode[]): readonly PaintNode[] {
	let result: PaintNode[] | undefined

	for (let i = 0; i < nodes.length; i++) {
		let node = nodes[i]
		if (node instanceof PaintRangeMarker) {
			result ??= nodes.slice(0, i)

			for (let child of node.range.walkNodes()) {
				result.push(child)
			}
		}

		result?.push(node)
	}

	return result ?? nodes
}


/** Own a list of siblings before a marker, or the complete component child list. */
export class PaintSlotRange {

	/** An unparented range contributes its members to a containing template's roots. */
	private parent: PaintGroup | null

	/** Stable end of a nested insertion range. */
	private before: PaintNode | null

	/** Root slots synchronize the whole group until moved into a sibling list. */
	private wholeGroup: boolean

	/** Keep logical roots so independently updated blocks can change their length. */
	private nodes: readonly PaintNode[] = []

	constructor(parent: PaintGroup | null, before: PaintNode | null) {
		this.parent = parent
		this.before = before
		this.wholeGroup = !!parent && !before
	}

	/** Component roots already have an authoritative list on the group. */
	private get members() {
		return this.wholeGroup ? this.parent!.childNodes : physicalNodes(this.nodes)
	}

	/** First member, excluding the insertion marker. */
	get firstNode() {
		return this.members[0] ?? null
	}

	/** Last member, excluding the insertion marker. */
	get lastNode() {
		return this.members.at(-1) ?? null
	}

	/** Iterate current physical members in source order. */
	walkNodes() {
		return this.members.values()
	}

	/** Include logical roots in a containing fragment without duplicating block contents. */
	collect(nodes: PaintNode[]) {
		for (let node of this.nodes) {
			nodes.push(node)
		}
	}

	/** Move this range alone, preserving adjacent siblings and the original marker. */
	moveBefore(parent: PaintGroup, before: PaintNode | null) {
		let nodes = this.members
		if (before && nodes.includes(before)) {
			return
		}

		if (this.wholeGroup) {
			this.nodes = nodes = nodes.slice()
		}

		parent.$insertNodes(nodes, before)
		this.parent = parent
		this.before = before
		this.wholeGroup = false
	}

	/** Detach the range without removing its insertion marker. */
	remove() {
		this.replace([])
	}

	/** Reconcile membership only when identities or order have changed. */
	replace(next: readonly PaintNode[]) {
		let parent = this.parent ?? this.before?.parent

		if (this.wholeGroup) {
			let roots = physicalNodes(next)
			if (!sameItems(parent!.childNodes, roots) || roots.some(isLeaving)) {
				if (parent!.connected) {
					this.sync(parent!, roots)
				}
				else {
					parent!.replaceChildren(roots)
				}
			}
		}
		else {
			// A cached outlet may have lent its children to a different wrapper.
			if (parent && this.nodes.some(node => node.parent !== parent)) {
				this.nodes = this.nodes.filter(node => node.parent === parent)
			}

			if (!sameItems(this.nodes, next)) {
				if (parent) {
					this.sync(parent, physicalNodes(next))
				}

				this.nodes = next
			}
		}
	}

	/** Stable siblings remain untouched. Move other nodes directly between live parents. */
	private sync(parent: PaintGroup, next: readonly PaintNode[]) {
		let previous = this.wholeGroup ? this.members.slice() : this.members
		if (previous.some(isLeaving)) {
			previous = previous.filter(node => !isLeaving(node))
		}
		
		if (new Set(next).size !== next.length) {
			throw new Error('A child can only occur once in a paint slot.')
		}

		let edits = getEditRecord(previous, next)

		// Release outgoing refs before a replacement or returning cached branch publishes its own.
		// Insertion boundaries always refer to stable siblings, never to deleted nodes.
		for (let edit of edits) {
			if (edit.type === EditType.Delete) {
				let node = previous[edit.fromIndex]
				if (node.parent === parent) {
					removePaintNode(node)
				}
			}
		}

		for (let edit of edits) {
			if (edit.type !== EditType.Delete) {
				let node = next[edit.toIndex]
				resumePaintNode(node)
				
				if (edit.type !== EditType.Leave) {
					parent.insertBefore(node, previous[edit.insertIndex] ?? this.before)
				}
			}
		}
	}
}


/** Skip edit record allocation for ordinary property updates. */
export function sameItems(previous: readonly unknown[], next: readonly unknown[]) {
	return previous === next || previous.length === next.length && next.every((node, i) => node === previous[i])
}
