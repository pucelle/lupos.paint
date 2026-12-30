import type {DataId} from './types'


/** Help to walk tree data. */
export abstract class DataWalker<D extends object, T extends string, I extends DataId> {

	/** Root of the active document. */
	abstract get rootId(): I | null

	/** Resolve a node or fail for a stale ID. */
	abstract getMust(id: I): D

	/** Resolve the parent of a registered node. */
	abstract getParentId(id: I): I | null

	/** Read children in schema order. */
	abstract getChildren(id: I, type?: T): readonly D[]

	/** Read an item's identity. */
	abstract idOf(item: D): I

	/** Resolve the indexed type. */
	abstract getType(id: I): T

	/** Walk a document or subtree in preorder, optionally filtering yielded types. */
	*walk(id: I | null = this.rootId, types?: readonly T[]): IterableIterator<D> {
		if (id === null) {
			return
		}

		let pending = [this.getMust(id)]

		while (pending.length) {
			let item = pending.pop()!
			let current = this.idOf(item)

			if (!types || types.includes(this.getType(current))) {
				yield item
			}

			let children = this.getChildren(current)
			for (let i = children.length - 1; i >= 0; i--) {
				pending.push(children[i])
			}
		}
	}

	/** Walk below a node without including it. */
	*walkDescendants(id: I): IterableIterator<D> {
		let iterator = this.walk(id)
		iterator.next()

		yield* iterator
	}

	/** Visit parents starting with the nearest. */
	*walkAncestors(id: I): IterableIterator<D> {
		let parent = this.getParentId(id)

		while (parent !== null) {
			yield this.getMust(parent)
			parent = this.getParentId(parent)
		}
	}

	/** Count edges to the root. */
	depthOf(id: I): number {
		let depth = 0

		for (let _ of this.walkAncestors(id)) {
			depth++
		}

		return depth
	}
}
