import {PaintDirty} from './dirty'
import type {PaintElement} from './nodes/element'
import type {PaintRenderer, PaintRendererOptions} from './renderer'
import type {PaintScene} from './scene'


/**
 * Deliver settled changes to each renderer,
 * sharing the normal and first-draw passes.
 */
export class PaintPresentation {

	/** Scene whose live nodes are drawn by all attached renderers. */
	private scene: PaintScene

	/** New invalidations, including writes made during renderer callbacks. */
	private pending = new PaintChanges()

	/** Stable membership for the renderer currently reading the scene. */
	private presenting: PaintChanges | null = null

	/** Only newly attached renderers need a full draw. */
	private replay = new Set<PaintRenderer>()

	/** Viewport changes require a draw even without scene changes. */
	private requested = new Set<PaintRenderer>()

	/** Only these attachments skip intermediate transition frames. */
	private deferDuringTransitions = new Set<PaintRenderer>()

	/** Private batches preserve the main renderer's dirty flags and retry state. */
	private deferred = new Map<PaintRenderer, PaintChanges>()

	/** A failed renderer retains its own missed changes until the next pass. */
	private missed = new Map<PaintRenderer, PaintChanges>()

	constructor(scene: PaintScene) {
		this.scene = scene
	}

	/** The current renderer's flags or outstanding changes outside a draw. */
	get current(): PaintChanges {
		if (this.presenting) {
			return this.presenting
		}

		if (!this.missed.size) {
			return this.pending
		}

		let changes = new PaintChanges()
		for (let missed of this.missed.values()) {
			changes.merge(missed)
		}

		changes.merge(this.pending)
		return changes
	}

	/** World propagation only depends on new inputs, even during a renderer retry. */
	flagsFor(node: PaintElement): PaintDirty {
		return this.pending.dirty.get(node) ?? PaintDirty.None
	}

	/** Accumulate the work that every existing renderer will receive. */
	mark(node: PaintElement, flags: PaintDirty) {
		this.pending.mark(node, flags)
	}

	/** Only current subscribers may have resources for a disconnected node. */
	detach(node: PaintElement) {
		this.pending.dirty.delete(node)
		if (this.scene.renderers.length && !this.scene.disposed) {
			this.pending.removed.add(node)
		}
	}

	/** Remember a new attachment, including one made while another target is drawing. */
	add(renderer: PaintRenderer, options?: PaintRendererOptions) {
		this.replay.add(renderer)
		if (options?.deferDuringTransitions) {
			this.deferDuringTransitions.add(renderer)
		}
	}

	/** First draws and viewport-only requests also need a final presentation. */
	get hasDeferredChanges(): boolean {
		return this.deferred.size > 0 || this.replay.size > 0
	}

	/** Coalesce view-only work independently of the scene dirty map. */
	request(renderer: PaintRenderer) {
		this.requested.add(renderer)
	}

	/** Drop all work associated with this connection. */
	remove(renderer: PaintRenderer) {
		this.replay.delete(renderer)
		this.requested.delete(renderer)
		this.deferDuringTransitions.delete(renderer)
		this.deferred.delete(renderer)
		this.missed.delete(renderer)

		if (!this.scene.renderers.length) {
			this.pending.removed.clear()
		}
	}

	/** Settle membership before any renderer can enqueue a new pass. */
	present(errors: unknown[]) {
		let targets = this.scene.renderers
		if (!targets.length) {
			this.pending.clear()
			return
		}

		let changes = this.pending
		let replay = this.replay
		let requested = this.requested
		
		if (changes.empty && !requested.size && !this.hasDeferredChanges && !this.missed.size) {
			return
		}

		if (replay.size) {
			this.replay = new Set()
		}

		// Snapshot all deferred work before a renderer callback can finish the last transition.
		let waiting = this.scene.transitions.$pending && this.deferDuringTransitions.size > 0
		if (waiting) {
			this.deferChanges(replay)
		}

		let full: PaintChanges | null = null
		if (replay.size) {
			full = replay.size === targets.length ? changes : new PaintChanges()
			full.clear()

			for (let node of this.scene.walkElements()) {
				full.dirty.set(node, PaintDirty.All)
			}
		}

		if (requested.size) {
			this.requested = new Set()
		}

		this.pending = new PaintChanges()

		for (let renderer of targets) {
			if (this.scene.renderers !== targets && !this.isAttached(renderer)) {
				continue
			}

			if (waiting && this.deferDuringTransitions.has(renderer)) {
				if (this.deferred.has(renderer)) {
					renderer.$deferInput?.()
				}
				continue
			}

			let batch = replay.has(renderer) ? full! : changes
			let deferred = this.deferred.get(renderer)
			if (deferred) {
				this.deferred.delete(renderer)
				deferred.merge(batch)
				batch = deferred
			}
			else if (batch.empty && !requested.has(renderer) && !this.missed.has(renderer)) {
				continue
			}

			this.draw(renderer, batch, errors)
		}
	}

	/** Accumulate incremental changes once per target, including viewport-only requests. */
	private deferChanges(replay: Set<PaintRenderer>) {
		for (let renderer of this.deferDuringTransitions) {
			if (replay.delete(renderer)) {
				// Delay the first tree traversal until the attachment can actually draw.
				this.replay.add(renderer)
			}
			else if (!this.pending.empty || this.requested.has(renderer) || this.missed.has(renderer)) {
				let batch = this.deferred.get(renderer)
				if (!batch) {
					this.deferred.set(renderer, batch = new PaintChanges())
				}
				batch.merge(this.pending)
			}
		}
	}

	/** Combine missed work only for this target and let later targets finish on failure. */
	private draw(renderer: PaintRenderer, batch: PaintChanges, errors: unknown[]) {
		let missed = this.missed.get(renderer)
		if (missed) {
			let combined = new PaintChanges()
			combined.merge(missed)
			combined.merge(batch)
			batch = combined
		}

		this.presenting = batch
		try {
			renderer.render(this.scene)
			this.missed.delete(renderer)
		}
		catch (error) {
			if (this.isAttached(renderer)) {
				this.missed.set(renderer, batch)
			}

			errors.push(error)
		}
		finally {
			this.presenting = null
		}
	}

	/** A removed and reattached instance must wait for its new first draw. */
	private isAttached(renderer: PaintRenderer): boolean {
		return this.scene.renderers.includes(renderer) && !this.replay.has(renderer)
	}

	/** Release queued nodes and renderer references on disposal. */
	dispose() {
		this.pending.clear()
		this.requested.clear()
		this.replay.clear()
		this.deferDuringTransitions.clear()
		this.deferred.clear()
		this.missed.clear()
	}
}


/** Shared flags and removals. Node properties always come from the live tree. */
class PaintChanges {

	/** Combined changes for each connected node. */
	readonly dirty = new Map<PaintElement, PaintDirty>()

	/** Disconnected nodes whose resources should be released. */
	readonly removed = new Set<PaintElement>()

	/** Skip renderers with no pending work. */
	get empty(): boolean {
		return !this.dirty.size && !this.removed.size
	}

	/** Merge flags and cancel any removal when a node reconnects. */
	mark(node: PaintElement, flags: PaintDirty) {
		let previous = this.dirty.get(node) ?? PaintDirty.None
		if ((previous & flags) !== flags) {
			this.dirty.set(node, previous | flags)
		}

		if (flags & PaintDirty.Structure) {
			this.removed.delete(node)
		}
	}

	/** Apply newer work after a failure, respecting intervening removals and remounts. */
	merge(newer: PaintChanges) {
		for (let [node, flags] of newer.dirty) {
			this.mark(node, flags)
		}

		for (let node of newer.removed) {
			this.dirty.delete(node)
			this.removed.add(node)
		}
	}

	/** Forget work that has no remaining consumers. */
	clear() {
		this.dirty.clear()
		this.removed.clear()
	}
}


/** Preserve a single original error and report multiple failures together. */
export function throwPaintErrors(errors: unknown[], message: string) {
	if (errors.length === 1) {
		throw errors[0]
	}
	else if (errors.length > 1) {
		throw new AggregateError(errors, message)
	}
}
