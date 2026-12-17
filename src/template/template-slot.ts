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
	private range: PaintSlotRange

	/** Positional content from the last successful application. */
	private items: SlotItem[] = []

	constructor(parent: PaintGroup | null = null, before: PaintNode | null = null) {
		this.range = new PaintSlotRange(parent, before)
	}

	/** Reuse compatible entries and commit structural changes after evaluating inputs. */
	update(content: PaintContent) {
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
		else if ('nodeType' in content) {
			next.push(content)
			nodes.push(content)
		}
		else {
			for (let item of content) {
				this.resolve(item, next, nodes)
			}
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
		this.update(null)
	}

	/** The containing template has already removed the complete subtree. */
	dispose() {
		this.release(this.items, [])
		this.items = []
	}
}
