import type {PaintGroup} from '../core/nodes/group'
import type {PaintNode} from '../core/nodes/node'


/** Own a list of siblings before a marker, or the complete component child list. */
export class PaintSlotRange {

	/** An unparented range contributes its members to a containing template's roots. */
	private parent: PaintGroup | null

	/** Stable end of a nested insertion range. */
	private before: PaintNode | null

	/** Only the nodes owned by this range, in source order. */
	private nodes: readonly PaintNode[] = []

	constructor(parent: PaintGroup | null, before: PaintNode | null) {
		this.parent = parent
		this.before = before
	}

	/** Add this fragment's current roots to a containing range. */
	collect(nodes: PaintNode[]) {
		for (let node of this.nodes) {
			nodes.push(node)
		}
	}

	/** Reconcile membership only when identities or order have changed. */
	replace(next: readonly PaintNode[]) {
		let parent = this.parent
		let before = this.before
		let previous = parent && !before ? parent.childNodes : this.nodes

		if (next.length === previous.length && next.every((node, index) => previous[index] === node)) {
			return
		}

		if (parent && !before) {
			parent.replaceChildren(next)
		}
		else if (parent) {
			let retained = new Set(next)
			if (retained.size !== next.length) {
				throw new Error('A child can only occur once in a paint slot.')
			}

			for (let node of previous) {
				if (!retained.has(node) && node.parent === parent) {
					node.remove()
				}
			}

			// Move in place to preserve connection and sparse sibling order.
			for (let i = next.length - 1; i >= 0; i--) {
				let node = next[i]
				if (node.parent !== parent || node.nextSibling !== before) {
					parent.insertBefore(node, before)
				}
				before = node
			}
		}

		this.nodes = next
	}
}
