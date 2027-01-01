import {JSONPatcher, type JSONPatchChange} from 'ff-kit'
import {DataStore} from './data-store'
import type {DataStep} from './data-transaction'
import type {DataChange, DataId, DataPosition} from './types'


/** Represents the state needed to apply and reverse a structural edit to a collection. */
interface TreeEdit<D, T, I extends DataId> {

	/** The parent that owns the destination collection. */
	parent: D
	key: string
	type: T

	/** The destination collection, reused even when empty. */
	children: D[]
	exists: boolean

	/** The affected identifiers, writes, and inverse operations for this edit. */
	step: Omit<DataStep<I>, 'rollback'>
}


/** Represents a tree operation with the fields required by its change type. */
type TreeChange<I extends DataId, K extends DataChange<I>['type']> = Extract<DataChange<I>, {type: K}>


/** Store the tree-type data items. */
export abstract class DataTree<D extends object, T extends string, I extends DataId>
	extends DataStore<D, T, I>
{

	/** Resolves the collection and validates the operation before changing live data. */
	protected editTree(change: DataChange<I>, key: string): DataStep<I> | null {
		let {id, path} = change
		let parent = this.getMust(id)
		let original = this.collection(parent, key)
		let children = original ?? []

		let edit: TreeEdit<D, T, I> = {
			parent,
			key,
			type: this.childTypes.get(key)!,
			children,
			exists: !!original,
			step: {
				patch: [change],
				undo: [],
				ids: [id],
				writes: [[parent, key], [children, '']],
			},
		}

		if (path.length === 2 && change.type === 'delete') {
			return this.removeMember(edit, change)
		}
		
		if (path.length !== 1) {
			throw new Error('Address descendants by their own ID')
		}

		switch (change.type) {
			case 'delete':
			case 'set':
				return this.editEmptyCollection(edit, change)
			case 'insert':
			case 'move':
			case 'order':
				return this.editOrder(edit, change)
			default:
				throw new Error('Invalid structural patch')
		}
	}

	/** Removes a member, keeping the live subtree for rollback and a detached snapshot for history. */
	private removeMember(edit: TreeEdit<D, T, I>, change: TreeChange<I, 'delete'>): DataStep<I> {
		let {key, type, children, step} = edit
		let {id, path} = change
		let childId = this.memberId(path[1])
		
		this.checkMember(childId, id, type)

		let index = this.indexOf(childId)
		let item = children[index]

		step.undo.push({
			type: 'insert',
			id,
			path: [key],
			value: structuredClone(item),
			position: this.anchor(childId),
		})

		for (let removed of this.unregister(childId)) {
			step.ids.push(removed)
		}
		children.splice(index, 1)

		let rollback = () => {
			this.register(item, type, id)
			children.splice(index, 0, item)
		}

		return {...step, rollback}
	}

	/** Creates or removes an empty optional collection during undo or redo. */
	private editEmptyCollection(edit: TreeEdit<D, T, I>, change: TreeChange<I, 'set' | 'delete'>): DataStep<I> {
		let {parent, key, exists, children, step} = edit
		let {id, path} = change
		let rollback: () => void

		if (change.type === 'delete' && exists && !children.length) {
			step.undo.push({type: 'set', id, path, after: []})
			Reflect.deleteProperty(parent, key)
			rollback = () => Reflect.set(parent, key, children)
		}
		else if (change.type === 'set' && !exists && Array.isArray(change.after) && !change.after.length) {
			step.undo.push({type: 'delete', id, path})
			Reflect.set(parent, key, children)
			rollback = () => Reflect.deleteProperty(parent, key)
		}
		else {
			throw new Error('Invalid structural patch')
		}

		return {...step, rollback}
	}

	/** Updates the order using identifiers so each moved subtree keeps its original objects. */
	private editOrder(
		edit: TreeEdit<D, T, I>,
		change: TreeChange<I, 'insert' | 'move' | 'order'>
	): DataStep<I> | null {
		let {parent, key, type, children, exists, step} = edit
		let {id, path} = change
		this.checkEdge(this.getType(id), type)

		// A tail insertion leaves all existing siblings in place.
		if (change.type === 'insert' && change.position === -1 && exists) {
			return {...step, rollback: this.insertMember(edit, change)}
		}

		let order = children.map(item => ({id: this.idOf(item)}))
		let restoreSource: (() => void) | undefined

		switch (change.type) {
			case 'order':
				this.reorderMembers(edit, change, order)
				break
			case 'insert':
				restoreSource = this.insertMember(edit, change, order)
				break
			case 'move':
				restoreSource = this.moveMember(edit, change, order)
				break
		}

		if (!exists) {
			Reflect.set(parent, key, children)
			step.undo.push({type: 'delete', id, path})
		}
		else if (order.length === children.length
			&& order.every((member, i) => member.id === this.idOf(children[i]))
		) {
			return null
		}

		let previous = children.slice()
		children.length = order.length

		for (let [index, member] of order.entries()) {
			children[index] = this.getMust(member.id)
		}

		let rollback = () => {
			children.length = previous.length

			for (let [index, item] of previous.entries()) {
				children[index] = item
			}

			if (!exists) {
				Reflect.deleteProperty(parent, key)
			}

			restoreSource?.()
		}

		return {...step, rollback}
	}

	/** Reorders the collection only if every current member identifier appears exactly once. */
	private reorderMembers(edit: TreeEdit<D, T, I>, change: TreeChange<I, 'order'>, order: {id: I}[]) {
		if (!edit.exists) {
			throw new Error('Missing collection for order')
		}

		if (change.after.length !== order.length || change.after.some(member => !('id' in member))) {
			throw new Error('Expected a complete child ID permutation')
		}

		let {id, path} = change
		edit.step.undo.push({type: 'order', id, path, after: order.slice()})
		JSONPatcher.apply(order, [{...change, path: []}], {strict: true, generateUndo: false})

		for (let member of order) {
			edit.step.ids.push(member.id)
		}
	}

	/** Indexes the new subtree and records its inverse deletion. */
	private insertMember(edit: TreeEdit<D, T, I>, change: TreeChange<I, 'insert'>, order?: {id: I}[]): () => void {
		let {key, type, step, children} = edit
		let {id, position} = change
		let item: D = structuredClone(change.value)
		let childId = this.idOf(item)

		if (order) {
			this.place(order, childId, position, false)
		}

		for (let added of this.register(item, type, id)) {
			step.ids.push(added)
		}

		step.undo.push({type: 'delete', id, path: [key, {id: childId}]})
		if (order) {
			return () => this.unregister(childId)
		}

		children.push(item)
		return () => {
			children.pop()
			this.unregister(childId)
		}
	}

	/** Moves a member and saves its sibling anchor so rollback can restore both parents. */
	private moveMember(
		edit: TreeEdit<D, T, I>,
		change: TreeChange<I, 'move'>,
		order: {id: I}[]
	): (() => void) | undefined {
		let {key, type, step} = edit
		let {id, path, from} = change
		let childId = this.memberId(change.member)
		let source = from ? from.id : id

		if (from && (from.path.length !== 1 || from.path[0] !== key)) {
			throw new Error('Invalid move source collection')
		}

		this.checkMember(childId, source, type)

		if (source !== id && this.$wouldCycle(childId, id)) {
			throw new Error('Cyclic move')
		}

		this.place(order, childId, change.position, source === id)
		step.ids.push(childId)

		let inverse: TreeChange<I, 'move'> = {
			type: 'move',
			id: source,
			path,
			member: {id: childId},
			position: this.anchor(childId),
		}

		step.undo.push(inverse)

		if (source === id) {
			return undefined
		}

		let owner = this.getMust(source)
		let siblings = this.collection(owner, key)!
		let index = this.indexOf(childId)
		let entry = this.entry(childId)

		inverse.from = {id, path}
		step.ids.push(source)
		step.writes.push([owner, key], [siblings, ''])
		siblings.splice(index, 1)
		entry.parentId = id

		return () => {
			siblings.splice(index, 0, entry.item)
			entry.parentId = source
		}
	}

	/** Stable tree operations never depend on a transient member index. */
	private memberId(member: unknown): I {
		if (!member || typeof member !== 'object' || !('id' in member) || Object.keys(member).length !== 1) {
			throw new Error('Expected a child ID')
		}

		return member.id as I
	}

	/** Reject stale parent claims, including attempts to remove the root. */
	private checkMember(id: I, parent: I, type: T) {
		if (this.getParentId(id) !== parent || this.getType(id) !== type) {
			throw new Error('Child does not belong to this collection')
		}
	}

	/** Anchor undo to the former next sibling whenever possible. */
	private anchor(id: I): DataPosition {
		let next = this.nextSiblingOf(id)
		return next ? {before: {id: this.idOf(next)}} : -1
	}

	/** Share JSONPatcher's offset and anchor rules. */
	private place(order: {id: I}[], id: I, position: DataPosition, moving: boolean) {
		if (typeof position === 'object') {
			this.memberId('before' in position ? position.before : position.after)
		}
		else if (typeof position !== 'number') {
			throw new Error('Missing position')
		}

		let change: JSONPatchChange = moving
			? {type: 'move', path: [], member: {id}, position}
			: {type: 'insert', path: [], value: {id}, position}

		JSONPatcher.apply(order, [change], {strict: true, generateUndo: false})
	}
}
