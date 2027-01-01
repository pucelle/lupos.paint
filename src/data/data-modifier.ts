import {JSONPatcher, SetMap} from 'ff-kit'
import type {JSONPatch, JSONPatchPath} from 'ff-kit'
import {trackSet} from 'lupos'
import {DataObserver} from './data-observer'
import {DataTree} from './data-tree'
import {DataTransaction} from './data-transaction'
import type {DataStep, TransactionAction} from './data-transaction'
import type {
	DataChange, DataId, DataPatch, DataPosition, DataTransactionOptions, DataTransactionResult,
} from './types'


/** Help to modify data items and record the edits. */
export class DataModifier<D extends object, T extends string = string, I extends DataId = DataId>
	extends DataTree<D, T, I>
{
	/** Topmost synchronous scope or explicit editing session. */
	private active?: DataTransaction<I>

	/** Unpublished sessions temporarily detached from the editor. */
	private paused = new Map<DataStep<I>[], Set<I>>()

	/** History subscribers that run before application listeners can edit again. */
	private histories = new Set<(result: DataTransactionResult<I>) => void>()

	/** One listener call per outer commit. */
	private listeners = new Set<(result: DataTransactionResult<I>) => void>()

	/** History and other document-bound state must reset on replacement. */
	private resets = new Set<() => void>()

	/** Cached views for this document. */
	private observer = new DataObserver<D, T, I>(this)

	/** Release proxies and reset document-bound subscribers. */
	override clear() {
		if (this.active || this.paused.size) {
			throw new Error('Close the current transaction first')
		}

		super.clear()
		this.observer.dispose()
		this.observer = new DataObserver(this)

		for (let reset of this.resets) {
			reset()
		}
	}

	/** @internal Records each outer commit before publishing it to application code. */
	$onCommit(record: (result: DataTransactionResult<I>) => void): () => boolean {
		this.histories.add(record)
		return () => this.histories.delete(record)
	}

	/** Subscribe to committed changes. Returns a disposer. */
	onChange(listener: (result: DataTransactionResult<I>) => void): () => boolean {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	/** Subscribe to document replacement. */
	onClear(listener: () => void): () => boolean {
		this.resets.add(listener)
		return () => this.resets.delete(listener)
	}

	/** Identify read-only structural array views. */
	$isChildKey(key: string): boolean {
		return this.childTypes.has(key)
	}

	/** Capture ordinary assignments made through an indexed item's view. */
	observe(item: D): D {
		return this.observer.observe(item)
	}

	/** Replace or remove a single property. */
	set(id: I, path: JSONPatchPath, value: unknown): DataTransactionResult<I> {
		return value === undefined ? this.delete(id, path) : this.apply([{type: 'set', id, path, after: value}])
	}

	/** Delete a field or array member. */
	delete(id: I, path: JSONPatchPath): DataTransactionResult<I> {
		return this.apply([{type: 'delete', id, path}])
	}

	/** Replace a contiguous range of an ordinary array. */
	splice(
		id: I,
		path: JSONPatchPath,
		index: number,
		deleteCount: number,
		values: readonly unknown[] = []
	): DataTransactionResult<I> {
		return this.apply([{type: 'splice', id, path, index, deleteCount, values}])
	}

	/** Attach a subtree to a typed collection. */
	insertChild(id: I, type: T, item: D, position: DataPosition = -1): DataTransactionResult<I> {
		return this.apply([{type: 'insert', id, path: [this.childKey(type)], value: item, position}])
	}

	/** Remove a non-root node and all of its descendants. */
	removeChild(id: I): DataTransactionResult<I> {
		let parent = this.parentOfChild(id)
		return this.delete(parent, [this.childKey(this.getType(id)), {id}])
	}

	/** Move a subtree without recreating the node or descendants. */
	moveChild(id: I, parent: I, position: DataPosition = -1): DataTransactionResult<I> {
		let source = this.parentOfChild(id)
		let path = [this.childKey(this.getType(id))]
		let change: DataChange<I> = {type: 'move', id: parent, path, member: {id}, position}

		if (source !== parent) {
			change.from = {id: source, path}
		}
		
		return this.apply([change])
	}

	/** Require an incoming structural edge. */
	private parentOfChild(id: I): I {
		let parent = this.getParentId(id)
		if (parent === null) {
			throw new Error('Cannot remove or move the document root')
		}
		return parent
	}

	/** Apply an ordinary JSONPatcher batch relative to an item. */
	patch(id: I, patch: JSONPatch, options?: DataTransactionOptions): DataTransactionResult<I> {
		return this.apply(patch.map(change => ({...change, id})), options)
	}

	/** Apply a wire batch as one savepoint, even inside a larger transaction. */
	apply(patch: DataPatch<I>, options?: DataTransactionOptions): DataTransactionResult<I> {
		return this.transaction(() => {
			let changes = structuredClone(patch)

			for (let i = 0; i < changes.length;) {
				let change = changes[i]

				if (!Array.isArray(change.path) || 'from' in change && change.type !== 'move') {
					throw new Error('Invalid data patch')
				}

				let key = change.path[0]
				let step: DataStep<I> | null

				if (typeof key === 'string' && this.childTypes.has(key)) {
					step = this.editTree(change, key)
					i++
				}
				else {
					let start = i++

					while (i < changes.length && changes[i].id === change.id
						&& !this.childTypes.has(changes[i].path[0] as string)) {
						i++
					}

					step = this.editFields(change.id, changes.slice(start, i))
				}

				if (step) {
					this.active!.$append([step])
					this.checkPaused(step)
				}
			}
		}, options)
	}

	/** Apply consecutive edits to the same item in one strict batch. */
	private editFields(id: I, patch: DataPatch<I>): DataStep<I> | null {
		let item = this.getMust(id)
		let writes: [object, string][] = []

		for (let change of patch) {
			if (typeof change.path[0] !== 'string' || 'from' in change) {
				throw new Error('Expected an item field or structural move')
			}
		}

		let result = JSONPatcher.apply(item, patch, {
			strict: true,
			retainRollback: true,
			onChange: (target, key) => writes.push([target, key]),
		})

		let rollback = result.rollback!

		try {
			if (this.idOf(item) !== id) {
				throw new Error('Data IDs are immutable')
			}
		}
		catch (error) {
			rollback()
			throw error
		}

		if (!result.undo.length) {
			return null
		}

		let undo = result.undo.map(change => ({...change, id}))
		return {patch, undo, ids: [id], writes, rollback}
	}

	/** Reject overlapping edits while a paused session still owns rollback state. */
	private checkPaused(step: DataStep<I>) {
		for (let ids of this.paused.values()) {
			if (step.ids.some(id => ids.has(id))) {
				throw new Error('Conflicting edit in a paused transaction')
			}
		}
	}

	/** Run a synchronous callback with automatic rollback on failure. */
	transaction(callback: () => unknown, options?: DataTransactionOptions): DataTransactionResult<I> {
		let transaction = this.beginTransaction(options)

		try {
			if (callback() instanceof Promise) {
				throw new Error('Use an explicit transaction for asynchronous edits')
			}
		}
		catch (error) {
			transaction.rollback()
			throw error
		}

		return transaction.commit()
	}

	/** Open a savepoint or a long-running outer edit. */
	beginTransaction(options: DataTransactionOptions = {}): DataTransaction<I> {
		let parent = this.active
		let origin = options.origin ?? parent?.options.origin ?? 'local'

		if (parent && origin !== parent.options.origin) {
			throw new Error('Pause the active transaction before changing origin')
		}

		let transaction: DataTransaction<I> = new DataTransaction({...options, origin}, (action, steps, result) => {
			this.handleTransaction(transaction, parent, action, steps, result)
		})

		this.active = transaction
		return transaction
	}

	/**
	 * Handles a transaction request.
	 * Only the active session can release its savepoint or publish edits.
	 */
	private handleTransaction(
		transaction: DataTransaction<I>,
		parent: DataTransaction<I> | undefined,
		action: TransactionAction,
		steps: DataStep<I>[],
		result?: DataTransactionResult<I>
	) {
		if (action === 'resume') {
			if (this.active || !this.paused.delete(steps)) {
				throw new Error('Cannot resume this transaction')
			}
			this.active = transaction
			return
		}

		if (this.active !== transaction || action === 'pause' && parent) {
			throw new Error('Invalid transaction nesting')
		}

		this.active = parent

		if (action === 'pause') {
			this.paused.set(steps, transaction.$collectChangedIds())
		}
		else if (action === 'rollback') {
			for (let i = steps.length - 1; i >= 0; i--) {
				steps[i].rollback()
			}
		}
		else if (parent) {
			parent.$append(steps)
		}
		else if (steps.length && result) {
			this.publish(steps, result)
		}
	}

	/** Fire Lupos invalidations and one document-level event after commit. */
	private publish(steps: DataStep<I>[], result: DataTransactionResult<I>) {
		for (let record of this.histories) {
			record(result)
		}

		let targets = new SetMap<object, string>()

		for (let step of steps) {
			for (let [target, key] of step.writes) {
				targets.add(target, key)
			}
		}

		for (let [target, keys] of targets.entries()) {
			trackSet(target, ...keys)
		}

		for (let listener of this.listeners) {
			listener(result)
		}
	}
}
