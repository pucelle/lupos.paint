import {Part, PartCallbackParameterMask, PartPositionType, ProjectionPart} from 'lupos'
import type {PaintGroup} from '../core/nodes/group'
import {PaintProjectionRange} from './projection-range'
import type {PaintNode} from '../core/nodes/node'
import type {PaintCompiledTemplateResult} from './template-result-compiled'
import {PaintTemplateSlot} from './template-slot'


/** Consecutive runs preserve the evaluation order of interleaved named and default children. */
export type PaintProjectionInput = PaintCompiledTemplateResult | readonly (readonly [string, PaintCompiledTemplateResult])[]


/** 
 * Represents the default and named content supplied to a single receiver.
 * lupos.html have no equivalent class, HTML already has its projected DOM nodes `<slot>`
 * and compiled parts available when the template is created.
 * In paint template, a `<slot>` tag will compile to this.
 */
export class PaintProjectionSource implements Part {

	/** Whether the caller is connected when a receiver requests more content. */
	private connected = false

	/** The component or group that receives the projected content. */
	private receiver!: PaintGroup

	/** The range for a receiver that accepts children directly without an outlet. */
	private directRange?: PaintProjectionRange

	/** The latest input, grouped when a receiver first requests a slot. */
	private pending?: PaintProjectionInput

	/** The default part, also indexed by the empty name when named parts exist. */
	private defaultPart?: PaintProjection

	/** The parts indexed by slot name, allocated only for named projection. */
	private namedParts?: Map<string, PaintProjection>

	/** The parts in the order the receiver first requested them. */
	private resolvedParts?: PaintProjection[]

	constructor(receiver: PaintGroup) {
		this.retarget(receiver)
	}

	/**
	 * Called after the caller connects.
	 * Connects projected content in the order the receiver requested it.
	 */
	afterConnectCallback(param: PartCallbackParameterMask | 0) {
		this.connected = true

		if (this.resolvedParts) {
			for (let part of this.resolvedParts) {
				if (!this.connected) {
					break
				}

				part.afterConnectCallback(param)
			}
		}
	}

	/**
	 * Called before the caller disconnects.
	 * Disconnects resolved content and waits for any pending leaves.
	 */
	beforeDisconnectCallback(param: PartCallbackParameterMask | 0): Promise<void> | void {
		this.connected = false

		if (this.resolvedParts) {
			return PaintTemplateSlot.disconnectSlots(this.resolvedParts, param, PartPositionType.Normal)
		}
	}

	/**
	 * Returns the part for a slot name.
	 * An empty name selects the same default content across updates.
	 */
	private getPart(name: string): PaintProjection | undefined {
		if (this.pending) {
			this.group(this.pending)
		}

		return name ? this.namedParts?.get(name) : this.defaultPart
	}

	/** Transfers caller-owned content without recreating it when a dynamic tag changes. */
	retarget(receiver: PaintGroup) {
		if (this.receiver?.isComponent()) {
			this.receiver.$projection = null
		}

		this.receiver = receiver
		if (receiver.isComponent() && receiver.$willRenderAnyContent) {
			if (this.directRange) {
				this.releaseDirectRange(this.directRange)
				this.directRange = undefined
			}

			receiver.$projection = this
		}
		else {
			this.directRange = new PaintProjectionRange(receiver, null)
		}
	}

	/** Releases the direct range so a replacement receiver can omit previously placed slots. */
	private releaseDirectRange(range: PaintProjectionRange) {
		if (this.connected) {
			this.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
		}

		if (this.resolvedParts) {
			for (let part of this.resolvedParts) {
				part.release(0, range)
			}
		}
	}

	/** Updates the supplied content and defers grouping until the receiver needs an outlet. */
	update(result: PaintProjectionInput) {
		this.pending = result

		if (this.directRange) {
			this.placeDirectRange(this.directRange, result)
		}
		else if (this.receiver.isComponent()) {
			this.receiver.willUpdate()
		}
	}

	/** Places each name once in caller order for a layout that receives its children directly. */
	private placeDirectRange(range: PaintProjectionRange, result: PaintProjectionInput) {
		if ('maker' in result) {
			let part = this.$resolvePart('')!
			range.replace(part.nodes!)
			part.place(range)
		}
		else {
			let nodes: PaintNode[] = []

			for (let [name] of result) {
				let part = this.getPart(name)!

				if (!part.nodes) {
					nodes.push(...this.resolve(name)!)
					part.place(range)
				}
			}
			range.replace(nodes)
		}
	}

	/** Groups inputs by name and reuses existing slots when a name appears again. */
	private group(result: PaintProjectionInput) {
		this.pending = undefined

		if ('maker' in result && !this.namedParts) {
			let part = this.defaultPart ??= new PaintProjection()
			part.input = result
			part.nodes = undefined
			return
		}

		if (!this.namedParts) {
			this.namedParts = new Map()

			if (this.defaultPart) {
				this.namedParts.set('', this.defaultPart)
			}
		}

		for (let part of this.namedParts.values()) {
			part.input = undefined
			part.nodes = undefined
		}

		let runs = 'maker' in result ? [['', result] as const] : result

		for (let [name, item] of runs) {
			let part = this.namedParts.get(name)

			if (!part) {
				part = new PaintProjection()
				this.namedParts.set(name, part)
			}
			
			part.add(item)
		}

		this.defaultPart = this.namedParts.get('')
	}

	/** An explicitly supplied empty template still suppresses its fallback. */
	has(name: string): boolean {
		return !!this.getPart(name)?.input
	}

	/**
	 * Returns the cached roots for a slot name,
	 * or `undefined` if the caller supplied no content for it.
	 */
	resolve(name = ''): PaintNode[] | undefined {
		return this.$resolvePart(name)?.nodes
	}

	/**
	 * Returns the caller-owned part for an outlet, preparing its roots on demand.
	 * @internal
	 */
	$resolvePart(name: string): PaintProjection | undefined {
		let part = this.getPart(name)

		if (part?.input) {
			part.prepare(this.resolvedParts ??= [], this.connected)
			return part
		}

		return undefined
	}

	/** Releases the supplied templates when their caller discards the component tag. */
	dispose() {
		if (this.resolvedParts) {
			for (let part of this.resolvedParts) {
				part.slot.dispose()
			}
		}

		this.pending = undefined
		this.defaultPart = undefined
		this.namedParts = undefined
		this.resolvedParts = undefined

		if (this.receiver.isComponent()) {
			this.receiver.$projection = null
		}
	}
}


/** Represents the lazily created content for one slot name. */
class PaintProjection extends ProjectionPart<PaintTemplateSlot | PaintProjectionRange> {

	/** The input for this name, or a list when other slots separate its occurrences. */
	input?: PaintCompiledTemplateResult | PaintCompiledTemplateResult[]

	/** The template slot created when the receiver first requests this name. */
	declare slot: PaintTemplateSlot

	/** The roots collected for this name, valid until the caller's next update. */
	nodes?: PaintNode[]

	/** Adds an input, creating a list only when the same name occurs more than once. */
	add(item: PaintCompiledTemplateResult) {
		if (!this.input) {
			this.input = item
		}
		else if (Array.isArray(this.input)) {
			this.input.push(item)
		}
		else {
			this.input = [this.input, item]
		}
	}

	/** Creates the slot on first use and collects its roots once per caller update. */
	prepare(resolvedParts: PaintProjection[], connected: boolean) {
		if (this.nodes) {
			return
		}

		if (!this.slot) {
			this.slot = new PaintTemplateSlot()
			resolvedParts.push(this)

			if (connected) {
				this.afterConnectCallback(0)
			}
		}

		this.slot.update(this.input)
		let nodes: PaintNode[] = []
		this.slot.collect(nodes)
		this.nodes = nodes
	}

	/** Connects the content once it has been placed and its caller is connected. */
	protected connect(param: PartCallbackParameterMask | 0) {
		this.slot.afterConnectCallback(param)
	}

	/** Disconnects the content and waits for all pending child transitions. */
	protected disconnect(param: PartCallbackParameterMask | 0): Promise<void> | void {
		return this.slot.beforeDisconnectCallback(param)
	}
}
