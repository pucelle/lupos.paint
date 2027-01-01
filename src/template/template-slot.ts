import {AwaitBlock, DIRECT_PART_CHANGE, getTemplatePartParameter, Part, PartCallbackParameterMask, PartPositionType, type ProjectionPart, SlotContentType, Template, TemplateListOperations, trackGet, updateTemplateResultList} from 'lupos'
import {PaintComment} from '../core/nodes/comment'
import {PaintSceneUpdater} from '../core/scene-updater'
import type {PaintComponent} from '../core/component'
import type {PaintGroup} from '../core/nodes/group'
import type {PaintNode} from '../core/nodes/node'
import {Text} from '../elements/text'
import {PaintProjectionRange} from './projection-range'
import {sameItems} from '../core/nodes/reconcile'
import {PaintTemplate} from './template'
import type {PaintTemplateMaker} from './template-maker'
import {isPaintCompiledTemplateResult, PaintCompiledTemplateResult} from './template-result-compiled'


/** Promise results may contain nested ranges, including independently pending entries. */
export type PaintRenderResult = PaintPrimitiveRenderResult | Promise<PaintPrimitiveRenderResult>


/** Synchronous values accepted in a dynamic content position. */
export type PaintPrimitiveRenderResult =
	| PaintCompiledTemplateResult
	| PaintNode
	| string
	| number
	| boolean
	| null
	| undefined
	| readonly PaintRenderResult[]


/** @internal Track array mutations without registering null or primitive union members. */
export function $trackPaintList<T>(value: T): T {
	if (Array.isArray(value)) {
		trackGet(value, '')
	}

	return value
}


/** A scalar owns its implicit text independently of user-supplied Text nodes. */
type SlotItem = PaintTemplate | PaintNode | {text: Text} | PaintTemplateSlot


/** Retain compatible templates, raw nodes and implicit text in one insertion range. */
export class PaintTemplateSlot implements Part {

	/** Disconnects row or projection slots that share a position in the enclosing template. */
	static disconnectSlots(
		slots: Iterable<Part>,
		param: PartCallbackParameterMask | 0,
		position: PartPositionType
	): Promise<void> | void {
		if (Array.isArray(slots) && slots.length === 1) {
			return (slots[0] as Part).beforeDisconnectCallback(getTemplatePartParameter(param, position))
		}

		return Template.disconnectParts(positioned(), param)

		/** Yields each slot with its position for the shared part dispatcher. */
		function* positioned(): IterableIterator<[Part, PartPositionType]> {
			for (let slot of slots) {
				yield [slot, position]
			}
		}
	}

	/** Whether the slot can connect content and apply asynchronous results. */
	connected = false

	/** The active promise, allocated only for asynchronous content. */
	declare private request?: AwaitBlock<PaintPrimitiveRenderResult>

	/** The caller-owned part currently placed in this outlet. */
	declare private projection?: ProjectionPart<PaintTemplateSlot>

	/** Membership of this range, independent of nested static siblings. */
	readonly range: PaintProjectionRange

	/** Positional content from the last successful application. */
	private items: SlotItem[] = []

	/** An uncached branch can return while its child parts disconnect. */
	private departing?: Map<PaintTemplate, Promise<void>>

	/** Lazily allocated on the first homogeneous template list. */
	private listOperations?: TemplateListOperations<PaintTemplate, PaintCompiledTemplateResult>

	/** Externally managed branches own their instances independently of this slot. */
	private external: PaintTemplate | null = null

	/** Optional compiler hint for homogeneous inputs. */
	readonly knownContentType: SlotContentType | null

	constructor(
		parent: PaintGroup | null = null,
		before: PaintNode | null = null,
		knownContentType: SlotContentType | null = null
	) {
		this.knownContentType = knownContentType
		this.range = new PaintProjectionRange(parent, before)
	}

	/** Called after the owner connects. Restores retained slot content. */
	afterConnectCallback(param: PartCallbackParameterMask | 0) {
		if (!this.connected) {
			this.connected = true

			try {
				this.request?.connect()
				this.connectContent(param)

				if (this.connected) {
					this.projection?.place(this, DIRECT_PART_CHANGE)
				}
			}
			catch (error) {
				this.connected = false
				throw error
			}
		}
	}

	/**
	 * Called before disconnection.
	 * Releases projected content or disconnects active templates,
	 * leaving cached alternatives untouched.
	 */
	beforeDisconnectCallback(param: PartCallbackParameterMask | 0): Promise<void> | void {
		this.connected = false
		this.request?.disconnect()
		if (this.projection) {
			return this.projection.release(param, this)
		}

		return Template.disconnectParts(this.activeTemplates(), param)
	}

	/** Yields the active templates and their positions for both keyed instances and ordinary lists. */
	private *activeTemplates(): IterableIterator<[PaintTemplate | PaintTemplateSlot, PartPositionType]> {
		if (this.external) {
			yield [this.external, PartPositionType.DirectChildNode]
		}
		else {
			for (let item of this.items) {
				if (item instanceof PaintTemplate || item instanceof PaintTemplateSlot) {
					yield [item, PartPositionType.DirectChildNode]
				}
			}
		}
	}

	/** Connects active templates after their inputs are applied and their nodes are in place. */
	private connectContent(param: PartCallbackParameterMask | 0 = DIRECT_PART_CHANGE) {
		if (this.connected) {
			for (let [template] of this.activeTemplates()) {
				if (!this.connected) {
					break
				}

				template.afterConnectCallback(param)
			}
		}
	}

	/** Reuse compatible entries and commit structural changes after evaluating inputs. */
	update(content: PaintRenderResult) {
		if (content instanceof Promise) {
			this.updateAwait(content)
			return
		}

		this.request?.dispose()
		this.applyContent(content)
	}

	/** Applies a synchronous result without cancelling its owning request. */
	private applyContent(content: PaintPrimitiveRenderResult) {
		if (content == null || typeof content === 'boolean') {
			this.clearContent()
			return
		}

		switch (this.knownContentType) {
			case SlotContentType.Text:
				this.updateText(content as string | number)
				return

			case SlotContentType.Node:
				this.updateNode(content as PaintNode)
				return

			case SlotContentType.NodeList:
				this.updateNodeList(content as readonly PaintNode[])
				return

			case SlotContentType.TemplateResult:
				this.updateTemplateResult(content as PaintCompiledTemplateResult)
				return

			case SlotContentType.TemplateResultList:
				this.updateTemplateResultList(content as readonly PaintCompiledTemplateResult[])
				return
		}

		// The common component update needs no temporary lists or structural work.
		let current = this.items.length === 1 ? this.items[0] : null
		if (current === content && 'nodeType' in current && this.range.$retainsSingle(current)) {
			return
		}
		if (current instanceof PaintTemplate && isPaintCompiledTemplateResult(content) && current.canUpdateBy(content)) {
			current.update(content.values)

			let roots = current.fixedRoots
			if (roots.length !== 1 || !this.range.$retainsSingle(roots[0])) {
				this.range.replace(roots)
			}
			return
		}

		this.replaceContent(content)
	}

	/** Resolves mixed content and reconciles its roots before connecting new entries. */
	private replaceContent(content: PaintPrimitiveRenderResult) {
		let next: SlotItem[] = []
		let nodes: PaintNode[] = []

		try {
			this.resolve(content, next, nodes)
			this.leaveReplaced(next)
			this.range.replace(nodes)
		}
		catch (error) {
			this.release(next, this.items)
			throw error
		}

		// Retained entries already have the slot's connection state.
		if (sameItems(this.items, next)) {
			return
		}

		this.release(this.items, next)
		this.items = next
		this.connectContent()
	}

	/** A nullable scalar allocates an implicit Text only while it has content. */
	private updateText(value: string | number) {
		let current = this.items[0] as {text: Text} | undefined
		if (current) {
			current.text.text = String(value)
		}
		else {
			let text = new Text(String(value))
			this.range.replace([text])
			this.items = [{text}]
		}
	}

	/** Node geometry and style updates are owned by the scene. */
	private updateNode(node: PaintNode) {
		if (this.items[0] !== node || !this.range.$retainsSingle(node)) {
			let nodes = [node]
			this.range.replace(nodes)
			this.items = nodes
		}
	}

	/** Snapshot membership because an observed array can be edited in place. */
	private updateNodeList(nodes: readonly PaintNode[]) {
		if (!sameItems(this.items, nodes)) {
			let copy = nodes.slice()
			this.range.replace(copy)
			this.items = copy
		}
	}

	/** Reuse a single template without allocating lists or checking each value kind. */
	private updateTemplateResult(result: PaintCompiledTemplateResult) {
		let current = this.items[0] as PaintTemplate | undefined
		if (current?.canUpdateBy(result)) {
			current.update(result.values)
		}
		else {
			this.updateTemplateResultList([result])
		}
	}

	/** Positional template lists can update their inputs without revisiting fixed root membership. */
	private updateTemplateResultList(results: readonly PaintCompiledTemplateResult[]) {
		this.listOperations ??= {
			replace: result => this.makeTemplate(result.maker, result.context).initialize(result.values),
			remove: template => template.dispose(),
			commit: (templates, changed) => {
				if (changed) {
					this.leaveReplaced(templates)

					let nodes: PaintNode[] = []
					for (let template of templates) {
						template.collect(nodes)
					}
					this.range.replace(nodes)
				}
			},
		}

		let previous = this.items as PaintTemplate[]
		this.items = updateTemplateResultList(previous, results, this.listOperations)
		
		if (this.items !== previous) {
			this.connectContent()
		}
	}

	/** Initialize a detached instance. Its owner applies the first inputs. */
	makeTemplate(maker: PaintTemplateMaker, context: unknown): PaintTemplate {
		if (this.departing) {
			for (let template of this.departing.keys()) {
				if (template.maker === maker && template.context === context) {
					this.departing.delete(template)
					return template
				}
			}
		}
		return maker.make(context)
	}

	/** A cached block controls lifetime while the slot controls placement. */
	updateExternalTemplate(template: PaintTemplate | null, values: readonly unknown[]) {
		template?.update(values)

		if (template !== this.external) {
			this.external?.leave()
			this.range.replace(template?.fixedRoots ?? [])
			this.external = template
			this.connectContent()
		}
	}

	/** A slot may own a regular list or display an externally managed branch. */
	hasContent(): boolean {
		return !!this.external || this.items.length > 0
	}

	/** Keeps the previous content until the fallback or result is ready. */
	updateAwait(promise: Promise<PaintPrimitiveRenderResult>, pending: PaintCompiledTemplateResult | null = null) {
		this.request ??= new AwaitBlock<PaintPrimitiveRenderResult>(
			value => {
				try {
					this.applyContent(value)
				}
				catch (error) {
					this.reportError(error)
				}
			},
			error => {
				this.clearContent()
				this.reportError(error)
			}
		)

		this.request.render(promise, this.connected, pending ?? undefined)
	}

	/** Reports asynchronous failures through the enclosing scene. */
	private reportError(error: unknown) {
		let anchor = this.range.anchor
		if (!anchor) {
			throw error
		}

		PaintSceneUpdater.reportError(anchor, error)
	}

	/** Places the requested projection or displays the fallback for a missing name. */
	project(receiver: PaintComponent | undefined, fallback: PaintCompiledTemplateResult | null, name = '') {
		let projection = receiver?.$projection?.$resolvePart(name)

		if (this.projection !== projection) {
			if (this.connected) {
				this.projection?.release(PartCallbackParameterMask.MoveImmediately, this)
			}
			this.projection = projection
		}

		this.update(projection?.nodes ?? fallback)

		if (this.connected) {
			projection?.place(this, DIRECT_PART_CHANGE)
		}
	}

	/** Flatten nested content in source order without flattening the scene. */
	private resolve(content: PaintRenderResult, next: SlotItem[], nodes: PaintNode[]) {
		if (content == null || typeof content === 'boolean') {
			return
		}

		let previous = this.items[next.length]
		if (typeof content === 'string' || typeof content === 'number') {
			let item = previous && 'text' in previous && !('nodeType' in previous)
				? previous
				: {text: new Text()}

			item.text.text = String(content)
			next.push(item)
			nodes.push(item.text)
		}
		else if (isPaintCompiledTemplateResult(content)) {
			let template: PaintTemplate
			if (previous instanceof PaintTemplate && previous.canUpdateBy(content)) {
				template = previous
				template.update(content.values)
			}
			else {
				template = this.makeTemplate(content.maker, content.context).initialize(content.values)
			}

			next.push(template)
			template.collect(nodes)
		}
		else if ('then' in content && typeof content.then === 'function' && !('nodeType' in content)) {
			let slot = previous instanceof PaintTemplateSlot && previous.request?.promise === content
				? previous
				: new PaintTemplateSlot(null, new PaintComment())

			if (slot !== previous) {
				slot.updateAwait(content)
			}

			next.push(slot)
			nodes.push(slot.range.anchor!)
		}
		else if ('nodeType' in content) {
			next.push(content)
			nodes.push(content)
		}
		else if (Array.isArray(content)) {
			for (let item of content) {
				this.resolve(item, next, nodes)
			}
		}
		else {
			throw new TypeError('Expected a paint template, node, scalar, promise or array.')
		}
	}

	/** Starts outgoing leaves. A removed row passes `null` to wait for all its child parts. */
	private leaveReplaced(next: SlotItem[] | null): Promise<void> | void {
		let pending: Promise<void>[] | undefined

		for (let i = 0; i < this.items.length; i++) {
			let item = this.items[i]
			if (item === next?.[i]) {
				continue
			}

			let wait
			if (item instanceof PaintTemplate) {
				wait = item.leave()
			}
			else if (item instanceof PaintTemplateSlot) {
				wait = item.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
			}

			if (wait && !next) {
				if (this.items.length === 1) {
					return wait
				}

				(pending ??= []).push(wait)
			}
		}

		if (pending) {
			return pending.length === 1 ? pending[0] : Promise.all(pending).then(() => {})
		}
	}

	/**
	 * Starts leaving the slot's content.
	 * A removed row can return before its transitions finish.
	 */
	leave(): Promise<void> | void {
		this.connected = false
		this.request?.disconnect()
		return this.leaveReplaced(null)
	}

	/** Releases discarded templates and nested slots. */
	private release(items: SlotItem[], retained: SlotItem[]) {
		for (let i = 0; i < items.length; i++) {
			let item = items[i]
			if (item !== retained[i] && (item instanceof PaintTemplate || item instanceof PaintTemplateSlot)) {
				item.dispose()
			}
		}
	}

	/** Include a dynamic fragment in a multi-root template. */
	collect(nodes: PaintNode[]) {
		this.range.collect(nodes)
	}

	/** Cancels any pending request and clears the content without disconnecting the slot. */
	clear() {
		this.update(null)
	}

	/** Removes displayed content while retaining the current promise identity. */
	private clearContent() {
		if (this.external) {
			this.updateExternalTemplate(null, [])
			return
		}

		let current = this.items.length === 1 && this.items[0] instanceof PaintTemplate
			? this.items[0]
			: null

		let pending = current ? current.leave() : this.leaveReplaced([])
		this.range.remove()

		if (current && pending) {
			let departing = this.departing ??= new Map()
			departing.set(current, pending)
			this.items = []

			// A restored branch can leave again before the first disconnect settles.
			let finish = () => {
				if (departing.get(current) === pending) {
					departing.delete(current)
					current.dispose()
				}
			}
			pending.then(finish, finish)
		}

		this.disposeContent()
	}

	/** The containing template has already removed the complete subtree. */
	dispose() {
		this.request?.dispose()
		this.disposeContent()
	}

	/** Releases the current content and its nested slots. */
	private disposeContent() {
		this.release(this.items, [])
		this.items = []
		this.external = null
	}
}
