import type {JSONArrayPosition, JSONPatchChange, JSONPatchPath} from 'ff-kit'


/** Stable document identity. Numeric and string IDs remain distinct. */
export type DataId = string | number

/** Tree schema shared by the index and the modifier. */
export interface DataStoreOptions<D, T extends string, I extends DataId> {

	/** Extract the immutable identity of a node. */
	idOf: (item: D) => I

	/** Type assigned to the document root. */
	rootType: T

	/** One distinct array property per child type. */
	childKeys: Partial<Record<T, string>>

	/** Optional parent and child type restrictions. */
	canContain?: (parent: T, child: T) => boolean
}

/** A collection addressed relative to an indexed item. */
export interface DataLocation<I extends DataId = DataId> {

	/** Owner of the collection. */
	id: I

	/** Collection path within the owner. */
	path: JSONPatchPath
}

/** Child placement accepts the same offsets and anchors as JSONPatcher. */
export type DataPosition = JSONArrayPosition

/** An item-relative JSON change. Only a move may name a different source parent. */
export type DataChange<I extends DataId = DataId> =
	| Exclude<JSONPatchChange, {type: 'move'}> & {id: I}
	| Extract<JSONPatchChange, {type: 'move'}> & {id: I, from?: DataLocation<I>}

/** Ordered changes suitable for history or transport. */
export type DataPatch<I extends DataId = DataId> = DataChange<I>[]

/** Determines history and collaboration behavior. */
export type DataChangeOrigin = 'local' | 'remote' | 'undo' | 'redo' | 'restore'

/** Metadata for a synchronous batch or an explicit editing session. */
export interface DataTransactionOptions {

	/** Defaults to local editing. */
	origin?: DataChangeOrigin

	/** Group nearby commits belonging to the same continuous edit. */
	mergeKey?: string

	/** Optional human-readable history label. */
	label?: string
}

/** One committed batch, with inverses already in replay order. */
export interface DataTransactionResult<I extends DataId = DataId> extends DataTransactionOptions {

	/** Executed operations. */
	patch: DataPatch<I>

	/** Operations restoring the preceding state. */
	undo: DataPatch<I>

	/** Owners and affected tree members. */
	changedIds: ReadonlySet<I>

	/** Source of this batch. */
	origin: DataChangeOrigin
}
