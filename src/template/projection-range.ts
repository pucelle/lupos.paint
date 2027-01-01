import type {EditRecord} from 'lupos'
import type {PaintTemplateSlot} from './template-slot'
import {isLeaving} from '../transitions/removal'
import {reconcileNodes, reorderRows, sameItems} from '../core/nodes/reconcile'
import type {PaintGroup} from '../core/nodes/group'
import type {PaintNode} from '../core/nodes/node'


/** The ranges that move with their markers when repositioned independently. */
const RANGES = new WeakMap<PaintNode, PaintProjectionRange>()


/** Represents the ordered roots of a projected or dynamically rendered range. */
export class PaintProjectionRange {

	/**
	 * Follows leading ranges until a node or an empty marker is reached.
	 * @internal
	 */
	static $firstPhysicalNode(nodes: readonly PaintNode[]): PaintNode | null {
		let node = nodes[0]
		
		while (node?.isComment()) {
			let first = RANGES.get(node)?.nodes[0]
			if (!first) {
				break
			}

			node = first
		}

		return node ?? null
	}

	/**
	 * Expands nested ranges before their markers into one shared array.
	 * Returns the original roots when no marker needs expansion.
	 * @internal
	 */
	static $physicalNodes(nodes: readonly PaintNode[]): readonly PaintNode[] {
		let result: PaintNode[] | undefined

		for (let i = 0; i < nodes.length; i++) {
			let node = nodes[i]
			let range = node.isComment() && RANGES.get(node)
			if (range) {
				result ??= nodes.slice(0, i)
				range.appendPhysicalNodes(result)
			}

			result?.push(node)
		}

		return result ?? nodes
	}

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

		if (before?.isComment() && !parent) {
			RANGES.set(before, this)
		}
	}

	/** Appends this range's members to the enclosing template in source order. */
	private appendPhysicalNodes(result: PaintNode[]) {
		for (let node of this.nodes) {
			if (node.isComment()) {
				RANGES.get(node)?.appendPhysicalNodes(result)
			}

			result.push(node)
		}
	}

	/** The marker or container that owns this range in the scene. */
	get anchor(): PaintNode | null {
		return this.before ?? this.parent
	}

	/** Component roots already have an authoritative list on the group. */
	private get members(): readonly PaintNode[] {
		return this.wholeGroup ? this.parent!.childNodes : PaintProjectionRange.$physicalNodes(this.nodes)
	}

	/**
	 * Returns whether the range still contains only the specified root,
	 * using live children for a whole group.
	 * @internal
	 */
	$retainsSingle(node: PaintNode): boolean {
		if (!this.parent && !this.before) {
			return this.nodes.length === 1 && this.nodes[0] === node
		}

		if (!this.wholeGroup || node.isComment()) {
			return false
		}

		let children = this.parent!.childNodes
		return children.length === 1 && children[0] === node && !isLeaving(node)
	}

	/** First member, excluding the insertion marker. */
	get firstNode(): PaintNode | null {
		return this.wholeGroup ? this.parent!.firstChild : PaintProjectionRange.$firstPhysicalNode(this.nodes)
	}

	/** Nested ranges end with their marker, so the last root is already physical. */
	get lastNode(): PaintNode | null {
		return this.wholeGroup ? this.parent!.lastChild : this.nodes.at(-1) ?? null
	}

	/** Iterate current physical members in source order. */
	walkNodes(): ArrayIterator<PaintNode> {
		return this.members.values()
	}

	/** Include logical roots in a containing fragment without duplicating block contents. */
	collect(nodes: PaintNode[]) {
		for (let node of this.nodes) {
			nodes.push(node)
		}
	}

	/** Moves the range into a parent, optionally before a sibling. */
	moveTo(parent: PaintGroup, before: PaintNode | null = null) {
		let nodes = this.members
		if (before && nodes.includes(before)) {
			return
		}

		if (this.wholeGroup) {
			nodes = nodes.slice()

			// The marker already owns its rows and will expand them on the next move.
			let nested = new Set<PaintNode>()
			
			for (let node of nodes) {
				let range = node.isComment() && RANGES.get(node)
				if (range) {
					for (let child of range.nodes) {
						nested.add(child)
					}
				}
			}

			this.nodes = nodes.filter(node => !nested.has(node))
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

	/**
	 * Replaces the loop's row roots, reusing the list when each row retains its single root.
	 * @internal
	 */
	$replaceRows(rows: readonly PaintTemplateSlot[], edits?: readonly EditRecord[]) {
		let parent = this.before?.parent
		if (!edits && rows.length === this.nodes.length && rows.every((row, i) =>
			row.range.$retainsSingle(this.nodes[i]) && this.nodes[i].parent === parent
		)) {
			return
		}

		let nodes: PaintNode[] = []
		for (let row of rows) {
			row.collect(nodes)
		}

		if (edits && parent && edits.length === rows.length
			&& reorderRows(parent, this.nodes, nodes, this.before!, edits)
		) {
			this.nodes = nodes
		}
		else {
			this.replace(nodes)
		}
	}

	/** Reconcile membership only when identities or order have changed. */
	replace(next: readonly PaintNode[]) {
		let parent = this.parent ?? this.before?.parent

		if (this.wholeGroup) {
			let roots = PaintProjectionRange.$physicalNodes(next)
			if (!sameItems(parent!.childNodes, roots) || roots.some(isLeaving)) {
				if (parent!.attached) {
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
					this.sync(parent, PaintProjectionRange.$physicalNodes(next))
				}

				this.nodes = next
			}
		}
	}

	/** Stable siblings remain untouched. Move other nodes directly between live parents. */
	private sync(parent: PaintGroup, next: readonly PaintNode[]) {
		let previous = this.members

		// A whole group exposes a live child list. Take a snapshot before edits change that list.
		if (this.wholeGroup || previous.some(isLeaving)) {
			previous = previous.filter(node => !isLeaving(node))
		}

		if (next.length > 1 && new Set(next).size !== next.length) {
			throw new Error('A child can only occur once in a paint slot.')
		}

		reconcileNodes(parent, previous, next, this.before)
	}
}
