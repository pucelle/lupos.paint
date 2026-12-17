import {physicalNodes} from './slot-range'
import type {PaintElement} from '../core/nodes/element'
import type {PaintGroup} from '../core/nodes/group'
import type {PaintNode} from '../core/nodes/node'
import type {PaintTemplateSlot} from './template-slot'


/** A compiler-created fragment can include top-level dynamic content. */
export interface PaintTemplateInstance {

	/** Static roots and dynamic ranges in source order. */
	roots: readonly (PaintNode | PaintTemplateSlot)[]

	/** Apply dynamic inputs after render tracking has ended. */
	update?(values: readonly unknown[], previous: readonly unknown[] | undefined): void

	/** Release event handlers and nested slots when this instance is discarded. */
	parts?: readonly {dispose(): void}[]
}


/** Shared initialization code, hoisted once per compiled template literal. */
export class PaintTemplateMaker {

	/** Create a fresh detached subtree for each use of the literal. */
	readonly init: (context: unknown, element?: PaintElement) => PaintTemplateInstance

	constructor(init: PaintTemplateMaker['init']) {
		this.init = init
	}
}


/** A single render's expression values and lexical owner. */
export class PaintTemplateResult {

	/** Shared initialization code for this template. */
	readonly maker: PaintTemplateMaker

	/** Dynamic inputs evaluated in the render tracker. */
	readonly values: readonly unknown[]

	/** Receiver for event handlers and identity of the original rendering scope. */
	readonly context: unknown

	constructor(maker: PaintTemplateMaker, values: readonly unknown[], context: unknown) {
		this.maker = maker
		this.values = values
		this.context = context
	}
}


/** Compile a paint literal with luc so tags can resolve lexical constructors. */
export function paint(_strings: TemplateStringsArray, ..._values: unknown[]): PaintTemplateResult {
	throw new Error('Uncompiled paint template. Compile this file with the Lupos compiler (luc -e).')
}


/** Retain generated nodes and bindings across renders of one template site. */
export class PaintTemplate {

	/** Literal site shared by compatible results. */
	readonly maker: PaintTemplateMaker

	/** Original receiver for all bindings in this instance. */
	readonly context: unknown

	/** Only a successful update can serve as the next comparison baseline. */
	private previous: readonly unknown[] | undefined

	/** Per-use closures over actual scene nodes. */
	private instance: PaintTemplateInstance

	constructor(result: PaintTemplateResult, element?: PaintElement) {
		this.maker = result.maker
		this.context = result.context
		this.instance = this.maker.init(this.context, element)

		try {
			this.update(result)
		}
		catch (error) {
			this.dispose()
			throw error
		}
	}

	/** Reuse only within the same rendering context. */
	canUpdateBy(result: PaintTemplateResult) {
		return this.maker === result.maker && this.context === result.context
	}

	/** Apply changed values without recreating the static subtree. */
	update(result: PaintTemplateResult) {
		let previous = this.previous

		// A later setter may throw after earlier writes. Replay every input on retry.
		this.previous = undefined
		this.instance.update?.(result.values, previous)
		this.previous = result.values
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

	/** Move a multi-root instance intact, including any dynamic content boundaries. */
	moveBefore(parent: PaintGroup, before: PaintNode | null) {
		let nodes: PaintNode[] = []
		this.collect(nodes)
		parent.$insertNodes(physicalNodes(nodes), before)
	}

	/** Release only bindings belonging to this template. */
	dispose() {
		for (let part of this.instance.parts ?? []) {
			part.dispose()
		}
	}
}
