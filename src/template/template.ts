import {disposeAfterRemoval, isLeaving} from './removal'
import {Template} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import type {PaintGroup} from '../core/nodes/group'
import type {PaintNode} from '../core/nodes/node'
import {physicalNodes} from './slot-range'
import type {PaintTemplateMaker, PaintTemplateInitResult} from './template-maker'
import {isPaintCompiledTemplateResult, PaintCompiledTemplateResult} from './template-result-compiled'


/** Retain generated nodes and bindings across renders of one template site. */
export class PaintTemplate extends Template<PaintTemplateMaker> {

	/** Only a successful update can serve as the next comparison baseline. */
	private previous: readonly unknown[] | undefined

	/** Per-use closures over actual scene nodes. */
	private instance: PaintTemplateInitResult

	constructor(instance: PaintTemplateInitResult, maker: PaintTemplateMaker, context: unknown)
	constructor(result: PaintCompiledTemplateResult, element?: PaintElement)
	constructor(
		input: PaintTemplateInitResult | PaintCompiledTemplateResult,
		target?: PaintTemplateMaker | PaintElement,
		context?: unknown
	) {
		let result = isPaintCompiledTemplateResult(input) ? input : null
		super(result ? result.maker : target as PaintTemplateMaker, result ? result.context : context)

		if (result) {
			this.instance = result.maker.init(result.context, target as PaintElement | undefined)
			this.initialize(result.values)
		}
		else {
			this.instance = input as PaintTemplateInitResult
		}
	}

	/** Clean up newly created parts on first-update failure. */
	initialize(values: readonly unknown[]) {
		try {
			this.update(values)
		}
		catch (error) {
			this.dispose()
			throw error
		}
		return this
	}

	/** Keep the last successful inputs for generated equality checks. */
	update(input: readonly unknown[] | PaintCompiledTemplateResult) {
		let values = isPaintCompiledTemplateResult(input) ? input.values : input
		let previous = this.previous

		// A failed setter may have already changed earlier fields. Replay all inputs on retry.
		this.previous = undefined
		this.instance.update?.(values, previous)
		this.previous = values
	}

	/** First physical node, including the current contents of a marker. */
	getFirstNode() {
		return this.getNodes()[0] ?? null
	}

	/** An outer slot may still be committing a physical edit. */
	hasConnectedRoot() {
		return this.getNodes().some(node => node.connected)
	}

	/** Only an interrupted exit can reuse an uncached instance. */
	hasLeavingRoot() {
		return this.getNodes().some(isLeaving)
	}

	/** A static root list never requires sibling reconciliation for property updates. */
	get fixedRoots(): readonly PaintNode[] | null {
		let roots = this.instance.roots
		return roots.every(root => 'nodeType' in root) ? roots : null
	}

	/** Collect roots, including the current members of dynamic root ranges. */
	collect(nodes: PaintNode[]) {
		for (let root of this.instance.roots) {
			if ('nodeType' in root) {
				nodes.push(root)
			}
			else {
				root.collect(nodes)
			}
		}
	}

	/** Expand dynamic ranges at the moment of placement or removal. */
	private getNodes() {
		let roots = this.fixedRoots
		if (roots) {
			return physicalNodes(roots)
		}

		let nodes: PaintNode[] = []
		this.collect(nodes)
		return physicalNodes(nodes)
	}

	/** Insert a new or recycled instance as one group of siblings. */
	insertNodesBefore(parent: PaintGroup, before: PaintNode | null) {
		parent.$insertNodes(this.getNodes(), before)
	}

	/** Detach the owned roots while retaining the instance for another insertion. */
	recycleNodes() {
		for (let node of this.getNodes()) {
			node.remove()
		}
	}

	/** Moving within a scene preserves existing connections. */
	moveNodesBefore(parent: PaintGroup, before: PaintNode | null) {
		this.insertNodesBefore(parent, before)
	}

	/** Preserve earlier imperative callers. */
	moveBefore(parent: PaintGroup, before: PaintNode | null) {
		this.moveNodesBefore(parent, before)
	}

	/** Release only bindings belonging to this template. */
	dispose() {
		let parts = this.instance.parts
		if (parts?.length) {
			disposeAfterRemoval(this.getNodes(), () => {
				for (let part of parts) {
					part.dispose()
				}
			})
		}
	}
}
