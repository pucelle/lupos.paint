import type {PaintGroup} from '../core/nodes/group'
import {PaintSlotRange} from './slot-range'
import type {PaintNode} from '../core/nodes/node'
import type {PaintTemplateResult} from './template'
import {PaintTemplateSlot} from './template-slot'


/** Caller-owned content, instantiated only when the receiving component uses it. */
export class PaintProjection {

	/** Component selecting the physical placement. */
	private target!: PaintGroup

	/** A transparent dynamic layout receives real children before attachment. */
	private direct?: PaintSlotRange

	/** Retain a single set of nodes when the receiving component changes wrappers. */
	private content = new PaintTemplateSlot()

	/** Last result supplied by the caller, including its lexical event receiver. */
	private result!: PaintTemplateResult

	/** Reuse the last collected roots across receiver-only updates. */
	private nodes: PaintNode[] | null = null

	constructor(target: PaintGroup) {
		this.retarget(target)
	}

	/** Transfer caller-owned content without recreating it when a dynamic tag changes. */
	retarget(target: PaintGroup) {
		if (this.target?.isComponent()) {
			this.target.$projection = null
		}

		this.target = target
		if (target.isComponent() && target.$rendersContent) {
			this.direct = undefined
			target.$projection = this
		}
		else {
			this.direct = new PaintSlotRange(target, null)
		}
	}

	/** Parent inputs arrive before first connection or schedule one receiver update. */
	update(result: PaintTemplateResult) {
		this.result = result
		this.nodes = null
		if (this.direct) {
			this.direct.replace(this.resolve())
		}
		else if (this.target.isComponent()) {
			this.target.willUpdate()
		}
	}

	/** Resolve outside render tracking so child construction cannot capture caller dependencies. */
	resolve() {
		if (!this.nodes) {
			this.content.update(this.result)
			this.nodes = []
			this.content.collect(this.nodes)
		}
		return this.nodes
	}

	/** Release the supplied template when its caller discards the component tag. */
	dispose() {
		this.content.dispose()
		this.nodes = null
		if (this.target.isComponent()) {
			this.target.$projection = null
		}
	}
}
