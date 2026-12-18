import type {PaintGroup} from '../core/nodes/group'
import {PaintSlotRange} from './slot-range'
import type {PaintNode} from '../core/nodes/node'
import type {PaintCompiledTemplateResult} from './template-result-compiled'
import {PaintTemplateSlot} from './template-slot'


/** Consecutive runs preserve the evaluation order of interleaved named and default children. */
export type PaintProjectionInput = PaintCompiledTemplateResult | readonly (readonly [string, PaintCompiledTemplateResult])[]


/** Caller-owned content, instantiated only when the receiving component uses it. */
export class PaintProjection {

	/** Component selecting the physical placement. */
	private target!: PaintGroup

	/** A transparent dynamic layout receives real children before attachment. */
	private direct?: PaintSlotRange

	/** Each supplied name owns its own retained range and caller context. */
	private slots = new Map<string, PaintTemplateSlot>()

	/** Inputs are evaluated by the caller and materialized only for used names. */
	private results = new Map<string, PaintCompiledTemplateResult[]>()

	/** Reuse the last collected roots across receiver-only updates. */
	private nodes = new Map<string, PaintNode[]>()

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
	update(result: PaintProjectionInput) {
		this.nodes.clear()
		this.results.clear()

		if ('maker' in result) {
			this.results.set('', [result])
		}
		else {
			for (let [name, item] of result) {
				let values = this.results.get(name)
				if (values) {
					values.push(item)
				}
				else {
					this.results.set(name, [item])
				}
			}
		}

		if (this.direct) {
			let nodes: PaintNode[] = []

			for (let name of this.results.keys()) {
				nodes.push(...this.resolve(name)!)
			}

			this.direct.replace(nodes)
		}
		else if (this.target.isComponent()) {
			this.target.willUpdate()
		}
	}

	/** An explicitly supplied empty template still suppresses its fallback. */
	has(name: string) {
		return this.results.has(name)
	}

	/** Resolve outside render tracking so construction cannot capture caller dependencies. */
	resolve(name = '') {
		let results = this.results.get(name)
		if (!results) {
			return undefined
		}

		let nodes = this.nodes.get(name)
		if (!nodes) {
			let slot = this.slots.get(name)
			if (!slot) {
				slot = new PaintTemplateSlot()
				this.slots.set(name, slot)
			}

			slot.update(results.length === 1 ? results[0] : results)
			nodes = []
			slot.collect(nodes)
			this.nodes.set(name, nodes)
		}

		return nodes
	}

	/** Release the supplied templates when their caller discards the component tag. */
	dispose() {
		for (let slot of this.slots.values()) {
			slot.dispose()
		}

		this.slots.clear()
		this.results.clear()
		this.nodes.clear()

		if (this.target.isComponent()) {
			this.target.$projection = null
		}
	}
}
