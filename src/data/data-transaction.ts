import type {DataId, DataPatch, DataTransactionOptions, DataTransactionResult} from './types'


/** One reversible step of an uncommitted batch. */
export interface DataStep<I extends DataId> {

	/** Forward snapshot. */
	patch: DataPatch<I>

	/** Serializable inverse. */
	undo: DataPatch<I>

	/** Affected tree identities. */
	ids: I[]

	/** Reactive writes to publish on commit. */
	writes: [object, string][]

	/** Restore live state on failure. */
	rollback: () => void
}


/** Represents an action a transaction session can request from its modifier. */
export type TransactionAction = 'pause' | 'resume' | 'commit' | 'rollback'


/** Data edit transaction, can collect multiple edits. */
export class DataTransaction<I extends DataId> {

	/** Unpublished modifications in execution order. */
	private steps: DataStep<I>[] = []

	/** Session state guards against stale handles. */
	private state: 'active' | 'paused' | 'closed' = 'active'

	/** Source and merge metadata. */
	readonly options: DataTransactionOptions

	/** Transfer control back to the owning modifier. */
	private readonly finish: (action: TransactionAction, steps: DataStep<I>[], result?: DataTransactionResult<I>) => void

	constructor(options: DataTransactionOptions, finish: DataTransaction<I>['finish']) {
		this.options = {...options}
		this.finish = finish
	}

	/** Append successful work to this session. */
	$append(steps: DataStep<I>[]) {
		for (let step of steps) {
			this.steps.push(step)
		}
	}

	/** Temporarily release the modifier for independent edits. */
	pause() {
		this.require('active')
		this.finish('pause', this.steps)
		this.state = 'paused'
	}

	/** Reattach after independent operations have finished. */
	resume() {
		this.require('paused')
		this.finish('resume', this.steps)
		this.state = 'active'
	}

	/** Merge into the parent or publish the outer batch. */
	commit(): DataTransactionResult<I> {
		this.require('active')

		let result = this.summarize()
		this.finish('commit', this.steps, result)
		this.state = 'closed'
		this.steps = []

		return result
	}

	/** Returns forward edits in order and inverse edits in reverse order. */
	private summarize(): DataTransactionResult<I> {
		let {steps, options} = this
		let patch = steps.flatMap(step => step.patch)
		let undo = steps.toReversed().flatMap(step => step.undo)
		let changedIds = this.$collectChangedIds()

		return {...options, origin: options.origin ?? 'local', patch, undo, changedIds}
	}

	/** @internal Returns the affected identifiers for conflict checks and commit notifications. */
	$collectChangedIds(): Set<I> {
		let changedIds = new Set<I>()

		for (let step of this.steps) {
			for (let id of step.ids) {
				changedIds.add(id)
			}
		}

		return changedIds
	}

	/** Discard this savepoint in reverse execution order. */
	rollback() {
		this.require('active')
		this.finish('rollback', this.steps)
		this.state = 'closed'
		this.steps = []
	}

	/** Reject invalid state transitions. */
	private require(state: string) {
		if (this.state !== state) {
			throw new Error('Transaction is ' + this.state)
		}
	}
}
