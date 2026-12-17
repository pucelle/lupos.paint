import type {PaintComponent} from '../core/component'
import type {PaintGroup} from '../core/nodes/group'
import type {PaintNode} from '../core/nodes/node'
import {Text} from '../elements/text'
import {PaintSlotRange} from './slot-range'
import {PaintTemplate, PaintTemplateResult} from './template'


/** Values accepted in a dynamic content position. */
export type PaintContent =
	| PaintTemplateResult
	| PaintNode
	| string
	| number
	| boolean
	| null
	| undefined
	| readonly PaintContent[]


/** A scalar owns its implicit text independently of user-supplied Text nodes. */
type SlotItem = PaintTemplate | PaintNode | {text: Text}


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

	constructor(parent: PaintGroup | null = null, before: PaintNode | null = null) {
		this.range = new PaintSlotRange(parent, before)
	}

	/** Reuse compatible entries and commit structural changes after evaluating inputs. */
	update(content: PaintContent) {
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

	/** A slot places caller-owned nodes without adding a layout container. */
	project(owner: PaintComponent | undefined, fallback: PaintTemplateResult | null) {
		this.update(owner?.$projection?.resolve() ?? fallback)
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
			let item = previous && !('nodeType' in previous) && !(previous instanceof PaintTemplate)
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
			throw new TypeError('Expected a paint template, node, scalar or array.')
		}
	}

	/** Release discarded template bindings after their nodes have disconnected. */
	private release(items: SlotItem[], retained: SlotItem[]) {
		for (let i = 0; i < items.length; i++) {
			let item = items[i]
			if (item instanceof PaintTemplate && item !== retained[i]) {
				item.dispose()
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
