import {disposeAfterRemoval} from './removal'
import {CacheableKeyedBlock, KeyedBlock, SlotContentType, TemplateListOperations, trackGet, updateTemplateResultList} from 'lupos'
import type {PaintComponent} from '../core/component'
import type {PaintGroup} from '../core/nodes/group'
import type {PaintNode} from '../core/nodes/node'
import {Text} from '../elements/text'
import {PaintAwaitBlock} from '../blocks/await'
import {PaintRangeMarker, PaintSlotRange, sameItems} from './slot-range'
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


/** Compatibility names for pre-refactor paint renderers. */
export type PaintContent = PaintRenderResult
export type PaintResolvedContent = PaintPrimitiveRenderResult


/** @internal Track array mutations without registering null or primitive union members. */
export function $trackPaintList<T>(value: T) {
	if (Array.isArray(value)) {
		trackGet(value, '')
	}

	return value
}


/** A scalar owns its implicit text independently of user-supplied Text nodes. */
type SlotItem = PaintTemplate | PaintNode | {text: Text} | {block: PaintAwaitBlock}


/** Retain compatible templates, raw nodes and implicit text in one insertion range. */
export class PaintTemplateSlot {

	/** Membership of this range, independent of nested static siblings. */
	readonly range: PaintSlotRange

	/** Positional content from the last successful application. */
	private items: SlotItem[] = []

	/** An uncached branch may still reverse while its physical roots are leaving. */
	private departing?: Set<PaintTemplate>

	/** Explicitly managed templates use the common keyed block selection rules. */
	private block?: KeyedBlock<PaintCompiledTemplateResult, PaintTemplate>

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
		this.range = !parent && before instanceof PaintRangeMarker ? before.range : new PaintSlotRange(parent, before)
	}

	/** Reuse compatible entries and commit structural changes after evaluating inputs. */
	update(content: PaintRenderResult) {
		if (content == null || typeof content === 'boolean') {
			this.clear()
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
		if (current instanceof PaintTemplate && isPaintCompiledTemplateResult(content) && current.canUpdateBy(content)) {
			let roots = current.fixedRoots
			if (roots) {
				current.update(content.values)
				this.range.replace(roots)
				return
			}
		}

		let next: SlotItem[] = []
		let nodes: PaintNode[] = []

		try {
			this.resolve(content, next, nodes)
			this.range.replace(nodes)
		}
		catch (error) {
			this.release(next, this.items)
			throw error
		}

		this.release(this.items, next)
		this.items = next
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
		if (this.items[0] !== node) {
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
			if (!current.fixedRoots) {
				let nodes: PaintNode[] = []
				current.collect(nodes)
				this.range.replace(nodes)
			}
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
				if (changed || templates.some(template => !template.fixedRoots)) {
					let nodes: PaintNode[] = []
					for (let template of templates) {
						template.collect(nodes)
					}
					this.range.replace(nodes)
				}
			},
		}

		this.items = updateTemplateResultList(this.items as PaintTemplate[], results, this.listOperations)
	}

	/** Initialize a detached instance. Its owner applies the first inputs. */
	makeTemplate(maker: PaintTemplateMaker, context: unknown) {
		if (this.departing) {
			for (let template of this.departing) {
				if (template.maker === maker && template.context === context && template.hasLeavingRoot()) {
					this.departing.delete(template)
					return template
				}
			}
		}
		return maker.make(context)
	}

	/** A cached block controls lifetime while the slot controls placement. */
	updateExternalTemplate(template: PaintTemplate | null, values: readonly unknown[]) {
		if (template) {
			template.update(values)
			if (template !== this.external || !template.fixedRoots) {
				let nodes: PaintNode[] = []
				template.collect(nodes)
				this.range.replace(nodes)
			}
		}
		else {
			this.range.remove()
		}

		this.external = template
	}

	/** A slot may own a regular list or display an externally managed branch. */
	hasContent() {
		return !!this.external || this.items.length > 0
	}

	/** Show the pending template until this particular promise settles. */
	updateAwait(promise: Promise<PaintPrimitiveRenderResult>, pending: PaintCompiledTemplateResult | null) {
		let current = this.items[0]
		if (this.items.length === 1 && current && 'block' in current && !('nodeType' in current) && current.block.promise === promise) {
			current.block.pending(pending)
			return
		}

		let block = new PaintAwaitBlock(promise)
		try {
			block.pending(pending)
			this.range.replace([block])
		}
		catch (error) {
			block.dispose()
			throw error
		}

		this.release(this.items, [])
		this.items = [{block}]
	}

	/** A slot places caller-owned nodes without adding a layout container. */
	project(owner: PaintComponent | undefined, fallback: PaintCompiledTemplateResult | null, name = '') {
		this.update(owner?.$projection?.resolve(name) ?? fallback)
	}

	/** Reconnect a previously selected cached branch after refreshing its inputs. */
	updateBranch(result: PaintCompiledTemplateResult | null | undefined) {
		this.updateKeyed(result?.maker, result, true)
	}

	/** Reset uncached state at a key change, or restore the instance saved for this key. */
	updateKeyed(key: unknown, result: PaintCompiledTemplateResult | null | undefined, cache = false) {
		this.block ??= cache ? new CacheableKeyedBlock(this) : new KeyedBlock(this)
		this.block.update(key, result)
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
			let item = previous && 'block' in previous && !('nodeType' in previous) && previous.block.promise === content
				? previous
				: {block: new PaintAwaitBlock(content)}

			next.push(item)
			nodes.push(item.block)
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

	/** Release discarded template bindings after their nodes have disconnected. */
	private release(items: SlotItem[], retained: SlotItem[]) {
		for (let i = 0; i < items.length; i++) {
			let item = items[i]
			if (item !== retained[i]) {
				if (item instanceof PaintTemplate) {
					item.dispose()
				}
				else if ('block' in item && !('nodeType' in item)) {
					item.block.dispose()
				}
			}
		}
	}

	/** Include a dynamic fragment in a multi-root template. */
	collect(nodes: PaintNode[]) {
		this.range.collect(nodes)
	}

	/** Empty the slot while leaving its boundary intact. */
	clear() {
		this.range.remove()
		let current = this.items[0]

		if (this.items.length === 1 && current instanceof PaintTemplate && current.hasConnectedRoot()) {
			(this.departing ??= new Set()).add(current)
			this.items = []

			let nodes: PaintNode[] = []
			current.collect(nodes)

			disposeAfterRemoval(nodes, () => {
				if (this.departing?.delete(current)) {
					current.dispose()
				}
			})
		}

		this.dispose()
	}

	/** The containing template has already removed the complete subtree. */
	dispose() {
		this.release(this.items, [])
		this.items = []
		this.external = null
		this.block?.dispose()
		this.block = undefined
	}
}
