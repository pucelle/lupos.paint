import {trackGet} from 'lupos'
import type {PaintComponent} from '../core/component'
import type {PaintGroup} from '../core/nodes/group'
import type {PaintNode} from '../core/nodes/node'
import {Text} from '../elements/text'
import {PaintAwaitBlock} from './await-block'
import {PaintRangeMarker, PaintSlotRange, sameItems} from './slot-range'
import {PaintTemplate, PaintTemplateResult} from './template'


/** A known category remains valid across a temporary null or undefined. */
export enum PaintSlotContentType {
	Text,
	Node,
	TemplateResult,
	NodeList,
	TemplateResultList,
}


/** Promise results may contain nested ranges, including independently pending entries. */
export type PaintContent = PaintResolvedContent | Promise<PaintResolvedContent>


/** Synchronous values accepted in a dynamic content position. */
export type PaintResolvedContent =
	| PaintTemplateResult
	| PaintNode
	| string
	| number
	| boolean
	| null
	| undefined
	| readonly PaintContent[]


/** @internal Track array mutations without registering null or primitive union members. */
export function trackPaintList<T>(value: T) {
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

	/** Only cached controls retain detached alternatives. */
	private branches?: Map<unknown, PaintTemplate>

	/** The active key for an uncached keyed block. */
	private key?: unknown

	/** Optional compiler hint for homogeneous inputs. */
	readonly knownContentType: PaintSlotContentType | null

	constructor(
		parent: PaintGroup | null = null,
		before: PaintNode | null = null,
		knownContentType: PaintSlotContentType | null = null
	) {
		this.knownContentType = knownContentType
		this.range = !parent && before instanceof PaintRangeMarker ? before.range : new PaintSlotRange(parent, before)
	}

	/** Reuse compatible entries and commit structural changes after evaluating inputs. */
	update(content: PaintContent) {
		if (content == null || typeof content === 'boolean') {
			this.clear()
			return
		}

		switch (this.knownContentType) {
			case PaintSlotContentType.Text:
				this.updateText(content as string | number)
				return

			case PaintSlotContentType.Node:
				this.updateNode(content as PaintNode)
				return

			case PaintSlotContentType.NodeList:
				this.updateNodes(content as readonly PaintNode[])
				return

			case PaintSlotContentType.TemplateResult:
				this.updateTemplate(content as PaintTemplateResult)
				return

			case PaintSlotContentType.TemplateResultList:
				this.updateTemplates(content as readonly PaintTemplateResult[])
				return
		}

		// The common component update needs no temporary lists or structural work.
		let current = this.items.length === 1 ? this.items[0] : null
		if (current instanceof PaintTemplate && content instanceof PaintTemplateResult && current.canUpdateBy(content)) {
			let roots = current.fixedRoots
			if (roots) {
				current.update(content)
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
	private updateNodes(nodes: readonly PaintNode[]) {
		if (!sameItems(this.items, nodes)) {
			let copy = nodes.slice()
			this.range.replace(copy)
			this.items = copy
		}
	}

	/** Reuse a single template without allocating lists or checking each value kind. */
	private updateTemplate(result: PaintTemplateResult) {
		let current = this.items[0] as PaintTemplate | undefined
		if (current?.canUpdateBy(result)) {
			current.update(result)
			if (!current.fixedRoots) {
				let nodes: PaintNode[] = []
				current.collect(nodes)
				this.range.replace(nodes)
			}
		}
		else {
			this.updateTemplates([result])
		}
	}

	/** Positional template lists can update their inputs without revisiting fixed root membership. */
	private updateTemplates(results: readonly PaintTemplateResult[]) {
		let previous = this.items as PaintTemplate[]
		let next = previous
		let changed = previous.length !== results.length
		try {
			for (let i = 0; i < results.length; i++) {
				let current = previous[i]
				let result = results[i]
				if (current?.canUpdateBy(result)) {
					current.update(result)
					changed ||= !current.fixedRoots
				}
				else {
					if (next === previous) {
						next = previous.slice(0, results.length)
					}
					next[i] = new PaintTemplate(result)
					changed = true
				}
			}

			if (changed) {
				if (next.length !== results.length) {
					next = next.slice(0, results.length)
				}
				let nodes: PaintNode[] = []
				for (let template of next) {
					template.collect(nodes)
				}
				this.range.replace(nodes)
			}
		}
		catch (error) {
			this.release(next, previous)
			throw error
		}

		if (previous !== next) {
			this.release(previous, next)
			this.items = next
		}
	}

	/** Show the pending template until this particular promise settles. */
	updateAwait(promise: Promise<PaintResolvedContent>, pending: PaintTemplateResult | null) {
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
	project(owner: PaintComponent | undefined, fallback: PaintTemplateResult | null, name = '') {
		this.update(owner?.$projection?.resolve(name) ?? fallback)
	}

	/** Reconnect a previously selected cached branch after refreshing its inputs. */
	updateBranch(result: PaintTemplateResult | null | undefined) {
		this.updateKeyed(result?.maker, result, true)
	}

	/** Reset uncached state at a key change, or restore the instance saved for this key. */
	updateKeyed(key: unknown, result: PaintTemplateResult | null | undefined, cache = false) {
		if (result == null) {
			this.range.remove()
			if (!cache) {
				this.dispose()
			}
			return
		}

		let previous = cache ? this.branches?.get(key) : this.items[0]
		let template: PaintTemplate
		if (previous instanceof PaintTemplate && (cache || key === this.key) && previous.canUpdateBy(result)) {
			template = previous
			template.update(result)
		}
		else {
			template = new PaintTemplate(result)
		}

		let nodes: PaintNode[] = []
		template.collect(nodes)
		try {
			this.range.replace(nodes)
		}
		catch (error) {
			if (template !== previous) {
				template.dispose()
			}
			throw error
		}

		if (template !== previous) {
			if (previous instanceof PaintTemplate) {
				previous.dispose()
			}

			if (cache) {
				this.branches ??= new Map()
				this.branches.set(key, template)
			}
			else {
				this.items = [template]
				this.key = key
			}
		}
	}

	/** Flatten nested content in source order without flattening the scene. */
	private resolve(content: PaintContent, next: SlotItem[], nodes: PaintNode[]) {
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
		else if (content instanceof PaintTemplateResult) {
			let template: PaintTemplate
			if (previous instanceof PaintTemplate && previous.canUpdateBy(content)) {
				template = previous
				template.update(content)
			}
			else {
				template = new PaintTemplate(content)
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
		this.dispose()
	}

	/** The containing template has already removed the complete subtree. */
	dispose() {
		this.release(this.items, [])
		this.items = []
		this.key = undefined

		if (this.branches) {
			for (let template of this.branches.values()) {
				template.dispose()
			}
			this.branches.clear()
		}
	}
}
