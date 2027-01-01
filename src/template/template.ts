import {deferRemoval} from '../transitions/removal'
import {PartCallbackParameterMask, Template} from 'lupos'
import type {PaintGroup} from '../core/nodes/group'
import type {PaintNode} from '../core/nodes/node'
import {PaintProjectionRange} from './projection-range'
import type {PaintTemplateMaker, PaintTemplateInitResult, PaintTemplatePart} from './template-maker'


/** Retain generated nodes and bindings across renders of one template site. */
export class PaintTemplate extends Template<PaintTemplateMaker> {

	/** Only a successful update can serve as the next comparison baseline. */
	private previous: readonly unknown[] | undefined

	/** Per-use closures over actual scene nodes. */
	private instance: PaintTemplateInitResult

	constructor(instance: PaintTemplateInitResult, maker: PaintTemplateMaker, context: unknown) {
		super(maker, context, instance.parts)
		this.instance = instance
	}

	/** Clean up newly created parts on first-update failure. */
	initialize(values: readonly unknown[]): this {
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
	update(values: readonly unknown[]) {
		let previous = this.previous

		// A failed setter may have already changed earlier fields. Replay all inputs on retry.
		this.previous = undefined
		this.instance.update?.(values, previous)
		this.previous = values
	}

	/** First physical node, including the current contents of a marker. */
	getFirstNode(): PaintNode | null {
		let first = this.instance.roots[0]
		if (first && !first.isComment()) {
			return first
		}

		return PaintProjectionRange.$firstPhysicalNode(this.instance.roots)
	}

	/** The logical roots, including markers whose contents can change independently. */
	get fixedRoots(): readonly PaintNode[] {
		return this.instance.roots
	}

	/** Appends the logical roots to a containing fragment. */
	collect(nodes: PaintNode[]) {
		for (let root of this.instance.roots) {
			nodes.push(root)
		}
	}

	/** Expands markers when placing or removing the template. */
	private getNodes(): readonly PaintNode[] {
		return PaintProjectionRange.$physicalNodes(this.instance.roots)
	}

	/** Insert a new or recycled instance as one group of siblings. */
	insertNodesBefore(parent: PaintGroup, before: PaintNode | null) {
		parent.$insertNodes(this.getNodes(), before)
	}

	/** Disconnects the parts and removes the roots together, waiting for any leave. */
	recycleNodes(): Promise<void> | void {
		let pending = this.leave()
		if (pending) {
			return pending
		}

		for (let node of this.getNodes()) {
			node.remove()
		}
	}

	/** Moving within a scene preserves existing connections. */
	moveNodesBefore(parent: PaintGroup, before: PaintNode | null) {
		this.insertNodesBefore(parent, before)
	}

	/** Keeps the roots attached during a leave while the owner reconciles the range. */
	override leave(): Promise<void> | void {
		let pending = super.leave()
		if (pending) {
			deferRemoval(this.getNodes(), pending)
		}

		return pending
	}

	/** Disposes the template’s parts once disconnection finishes. */
	dispose() {
		if (!this.parts?.length) {
			return
		}

		let pending = this.pendingDisconnect
			?? this.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)

		if (pending) {
			let finish = () => this.disposeParts()
			pending.then(finish, finish)
		}
		else {
			this.disposeParts()
		}
	}

	/** Disposes each part in template order. */
	private disposeParts() {
		let parts = this.parts!

		for (let i = 0; i < parts.length; i += 2) {
			let part = parts[i] as PaintTemplatePart[0]
			part.dispose()
		}
	}
}
