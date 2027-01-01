import {DataWalker} from './data-walker'
import type {DataId, DataStoreOptions} from './types'


/** A node's incoming edge. Only the root has no parent. */
interface DataEntry<D, T, I> {

	/** Original node, retained across moves. */
	item: D

	/** Child type inferred from its collection. */
	type: T

	/** Parent ID or null for the root. */
	parentId: I | null
}


/** Index a multi-type document by each item stable ID. */
export class DataStore<D extends object, T extends string = string, I extends DataId = DataId>
	extends DataWalker<D, T, I>
{

	/** Schema used to identify child collections. */
	protected readonly childTypes = new Map<string, T>()

	/** Child property for each configured type. */
	private readonly keys = new Map<T, string>()

	/** Immutable schema callbacks. */
	private readonly options: DataStoreOptions<D, T, I>

	/** Current document entries. */
	private entries = new Map<I, DataEntry<D, T, I>>()

	/** Current root identity. */
	private root: I | null = null

	constructor(options: DataStoreOptions<D, T, I>) {
		super()
		this.options = {...options}

		for (let type in options.childKeys) {
			let key = options.childKeys[type]
			if (!key || key === '__proto__' || this.childTypes.has(key)) {
				throw new Error('Invalid or duplicate child key')
			}

			this.childTypes.set(key, type)
			this.keys.set(type, key)
		}
	}

	/** Number of indexed nodes including the root. */
	get size(): number {
		return this.entries.size
	}

	/** Root identity, including zero and empty strings. */
	get rootId(): I | null {
		return this.root
	}

	/** Current root, or null after clearing. */
	get rootItem(): D | null {
		return this.root === null ? null : this.getMust(this.root)
	}

	/** Validate a replacement before discarding any current entries. */
	setRoot(item: D) {
		let entries = this.collect(item, this.options.rootType, null)
		this.clear()
		this.entries = entries
		this.root = this.idOf(item)
	}

	/** Release all document references. */
	clear() {
		this.entries.clear()
		this.root = null
	}

	/** Extract and validate a serializable identity. */
	idOf(item: D): I {
		let id = this.options.idOf(item)
		if (typeof id !== 'string' && !Number.isFinite(id)) {
			throw new Error('Invalid data ID')
		}
		return id
	}

	/** Whether an item belongs to this document. */
	has(id: I): boolean {
		return this.entries.has(id)
	}

	/** Look up an optional item. */
	get(id: I): D | undefined {
		return this.entries.get(id)?.item
	}

	/** Require a registered item. */
	getMust(id: I): D {
		return this.entry(id).item
	}

	/** Read an indexed edge or reject a stale patch. */
	protected entry(id: I): DataEntry<D, T, I> {
		let entry = this.entries.get(id)
		if (!entry) {
			throw new Error('Unknown data ID ' + id)
		}

		return entry
	}

	/** Type of an indexed node. */
	getType(id: I): T {
		return this.entry(id).type
	}

	/** Parent identity, null only at the root. */
	getParentId(id: I): I | null {
		return this.entry(id).parentId
	}

	/** @internal Checks a proposed parent against live edges and any earlier replay moves. */
	$wouldCycle(child: I, parent: I, moves?: ReadonlyMap<I, I>): boolean {
		let current: I | undefined = parent
		while (current !== undefined) {
			if (current === child) {
				return true
			}

			current = moves?.get(current) ?? this.entries.get(current)?.parentId ?? undefined
		}

		return false
	}

	/** Direct parent item. */
	getParent(id: I): D | null {
		let parent = this.getParentId(id)
		return parent === null ? null : this.getMust(parent)
	}

	/** Children in collection order or from one specific collection. */
	getChildren(id: I, type?: T): readonly D[] {
		let item = this.getMust(id)
		if (type !== undefined) {
			return this.collection(item, this.childKey(type)) ?? []
		}

		let children: D[] = []
		this.appendChildren(item, children)
		return children
	}

	/** Returns identities from a saved subtree independently of the live index. @internal */
	$snapshotIds(item: D): I[] {
		let nodes = [item]
		for (let node of nodes) {
			this.appendChildren(node, nodes)
		}

		return nodes.map(node => this.idOf(node))
	}

	/** Appends the children of a live or saved item in schema order. */
	private appendChildren(item: D, children: D[]) {
		for (let key of this.childTypes.keys()) {
			for (let child of this.collection(item, key) ?? []) {
				children.push(child)
			}
		}
	}

	/** Resolve a structural type to its property. */
	protected childKey(type: T): string {
		let key = this.keys.get(type)
		if (!key) {
			throw new Error('Unknown child type ' + type)
		}
		return key
	}

	/** Read an optional child array without creating it. */
	protected collection(item: D, key: string): D[] | undefined {
		let value = (item as Record<string, unknown>)[key]
		if (value !== undefined && !Array.isArray(value)) {
			throw new Error('Invalid child collection ' + key)
		}
		return value
	}

	/** Siblings of the same type including the item itself. */
	getSiblings(id: I): readonly D[] {
		let {parentId, type} = this.entry(id)
		return parentId === null ? [] : this.getChildren(parentId, type)
	}

	/** Current position within the incoming collection. */
	indexOf(id: I): number {
		return this.getSiblings(id).indexOf(this.getMust(id))
	}

	/** Nearest preceding sibling, if any. */
	previousSiblingOf(id: I): D | null {
		return this.siblingAt(id, -1)
	}

	/** Nearest following sibling, if any. */
	nextSiblingOf(id: I): D | null {
		return this.siblingAt(id, 1)
	}

	/** Returns the adjacent member or `null` at the collection boundary. */
	private siblingAt(id: I, offset: number): D | null {
		let siblings = this.getSiblings(id)
		return siblings[siblings.indexOf(this.getMust(id)) + offset] ?? null
	}

	/** Reject invalid schema edges before mutation. */
	protected checkEdge(parent: T, child: T) {
		if (this.options.canContain?.(parent, child) === false) {
			throw new Error('Invalid parent and child types')
		}
	}

	/** Stage an entire subtree so duplicate IDs and cycles never leave partial indexes. */
	private collect(item: D, type: T, parentId: I | null): Map<I, DataEntry<D, T, I>> {
		let staged = new Map<I, DataEntry<D, T, I>>()
		let pending: DataEntry<D, T, I>[] = [{item, type, parentId}]

		while (pending.length) {
			let entry = pending.pop()!
			let id = this.idOf(entry.item)
			if (staged.has(id) || parentId !== null && this.has(id)) {
				throw new Error('Duplicate or cyclic data ID ' + id)
			}
			staged.set(id, entry)

			for (let [key, childType] of this.childTypes) {
				let children = this.collection(entry.item, key)
				if (children?.length) {
					this.checkEdge(entry.type, childType)
					for (let child of children) {
						pending.push({item: child, type: childType, parentId: id})
					}
				}
			}
		}
		return staged
	}

	/** Register a validated subtree and return its IDs for notifications. */
	protected register(item: D, type: T, parentId: I): MapIterator<I> {
		let staged = this.collect(item, type, parentId)
		for (let [id, entry] of staged) {
			this.entries.set(id, entry)
		}
		return staged.keys()
	}

	/** Remove every descendant from the index. */
	protected unregister(id: I): I[] {
		let ids = Array.from(this.walk(id), item => this.idOf(item))
		for (let key of ids) {
			this.entries.delete(key)
		}
		return ids
	}
}
