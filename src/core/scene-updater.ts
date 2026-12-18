import {MiniHeap, UpdateQueue} from 'lupos'
import {PaintDirty} from './dirty'
import type {PaintElement} from './nodes/element'
import type {PaintGroup} from './nodes/group'
import {PaintNode} from './nodes/node'
import {PaintPresentation, throwPaintErrors} from './presentation'
import type {PaintRenderer, PaintRendererOptions} from './renderer'
import type {PaintResource} from './resource'
import type {PaintScene} from './scene'


/** Bound feedback between rendering, layout hooks and reactive setters. */
export const MAX_UPDATE_PASSES = 100

/** Only these changes are inherited by an entire subtree. */
const INHERITED = PaintDirty.Transform | PaintDirty.Opacity | PaintDirty.Visibility

/** Inputs that can affect natural bounds and placement. */
const MEASUREMENT_INPUTS = PaintDirty.Structure | PaintDirty.Geometry | PaintDirty.Layout


/** Run scene layout and presentation after Lupos finishes updating components. */
export class PaintSceneUpdater {

	/** Private resource scenes notify their consumers as soon as work is enqueued. */
	onSchedule?: () => void

	/** Forward content failures to the consuming scenes. */
	onFailure?: (error: unknown) => void

	/** Pending resource scenes must settle before renderer presentation. */
	private dependencies = new Set<PaintResource>()

	/** Owner of the tree and rendering target. */
	private scene: PaintScene

	/** Relay failures from direct Lupos updates to this scene's waiters. */
	private componentErrors: unknown[] = []

	/** Nodes whose natural bounds may have changed, including affected ancestors. */
	private measurements = new Set<PaintElement>()

	/** Dirty groups, including those whose assigned size changed during placement. */
	private arrangements = new Set<PaintGroup>()

	/** Active only during placement so moves before the pass cannot stale the ordering. */
	private arranging: MiniHeap<PaintGroup> | null = null

	/** Parent currently assigning dimensions to children. */
	private activeGroup: PaintGroup | null = null

	/** Nodes whose final bounds depend on changed geometry or placement. */
	private bounds = new Set<PaintElement>()

	/** Roots of subtrees with changed world properties. */
	private world = new Set<PaintElement>()

	/** Layout may need another pass if a hook changes an earlier input. */
	private layoutDirty = false

	/** Shared changes and renderer-specific delivery state. */
	private presentation: PaintPresentation

	/** Report target failures after callbacks have finished queuing changes. */
	private renderErrors: unknown[] = []

	/** A pending callback also covers writes made before it runs. */
	private scheduled = false

	/** Consecutive work passes since the last successful frame. */
	private passes = 0

	/** Allocated only when a caller waits for this frame. */
	private completion: PromiseWithResolvers<void> | null = null

	constructor(scene: PaintScene) {
		this.scene = scene
		this.presentation = new PaintPresentation(scene)
	}

	/** Whether this scene still has layout or presentation work. */
	get pending() {
		return this.scheduled
	}

	/** Register only resources whose private scene has pending work. */
	waitFor(resource: PaintResource) {
		this.dependencies.add(resource)
	}

	/** Report a component exception before Lupos handles errors at the queue boundary. */
	componentFailed(error: unknown) {
		this.componentErrors.push(error)
		this.requestPaint()
	}

	/** During rendering, expose only changes from the settled pass. */
	get dirtyNodes(): ReadonlyMap<PaintElement, PaintDirty> {
		return this.presentation.current.dirty
	}

	/** Removals are scoped to their previous scene, even after a cross-scene move. */
	get removedNodes(): ReadonlySet<PaintElement> {
		return this.presentation.current.removed
	}

	/** Mark a node and schedule only the phases affected by the new flags. */
	invalidate(node: PaintElement, flags: PaintDirty) {
		if (this.scene.disposed) {
			return
		}

		this.presentation.mark(node, flags)

		if (flags & MEASUREMENT_INPUTS) {
			this.layoutDirty = true

			for (let current: PaintElement | null = node; current; current = current.parent) {
				current.$invalidateMeasurement()

				// A descendant may already have queued this fixed frame without its parent.
				if (current !== node && this.measurements.has(current)) {
					break
				}

				this.measurements.add(current)
				if (current.isGroup()) {
					this.arrangements.add(current)
				}

				if (current !== node && current.$layoutBoundary) {
					break
				}
			}
		}

		if (flags & INHERITED) {
			this.world.add(node)
		}

		// A layout offset changes ancestor bounds without changing natural sizes.
		if (flags & (MEASUREMENT_INPUTS | PaintDirty.Transform)) {
			this.markBounds(flags & MEASUREMENT_INPUTS ? node : node.parent)
		}

		this.requestPaint()
	}

	/** Placement can change the enclosing bounds even across a fixed layout boundary. */
	private markBounds(node: PaintElement | null) {
		for (; node && !this.bounds.has(node); node = node.parent) {
			this.bounds.add(node)
			this.presentation.mark(node, PaintDirty.Layout)
		}
	}

	/** Schedule allocation-dependent work without restarting natural measurement. */
	arrange(node: PaintElement) {
		if (this.scene.disposed) {
			return
		}

		this.markBounds(node)
		if (node.isGroup() && !this.arrangements.has(node)) {
			this.arrangements.add(node)

			if (this.arranging && this.activeGroup === node.parent) {
				this.arranging.add(node)
			}
			else {
				this.layoutDirty = true
			}
		}

		this.requestPaint()
	}

	/** A move within this scene preserves the subtree and its connection. */
	move(node: PaintElement, parentChanged: boolean) {
		if (parentChanged) {
			this.invalidate(node, PaintDirty.Structure | INHERITED)
		}
		else {
			// Only the parent's layout depends on sibling order.
			this.presentation.mark(node, PaintDirty.Structure)
		}
	}

	/** Drop stale work as each node leaves this scene, including subtree descendants. */
	detach(node: PaintElement) {
		this.scene.transitions.$detach(node)
		this.measurements.delete(node)

		if (node.isGroup()) {
			this.arrangements.delete(node)
		}

		this.bounds.delete(node)
		this.world.delete(node)
		this.presentation.detach(node)
	}

	/** A new renderer needs a first draw even if the tree has settled. */
	rendererAdded(renderer: PaintRenderer, options?: PaintRendererOptions) {
		this.presentation.add(renderer, options)
		this.requestPaint()
	}

	/** The final timer may end without a property write to schedule delivery. */
	transitionsSettled() {
		if (this.presentation.hasDeferredChanges) {
			this.requestPaint()
		}
	}

	/** A view change joins the same settled presentation as scene mutations. */
	requestRenderer(renderer: PaintRenderer) {
		this.presentation.request(renderer)
		this.requestPaint()
	}

	/** Release a target's pending work without triggering another draw. */
	rendererRemoved(renderer: PaintRenderer) {
		this.presentation.remove(renderer)
	}

	/** Let Lupos finish observers and other pending updates before each pass. */
	requestPaint() {
		if (!this.scheduled && !this.scene.disposed) {
			this.scheduled = true
			this.onSchedule?.()
			UpdateQueue.whenComplete(() => this.flush())
		}
	}

	/** Resolve after the final pass, or reject if the frame cannot settle. */
	untilRendered(): Promise<void> {
		if (this.scene.disposed) {
			return Promise.resolve()
		}

		if (!this.completion) {
			this.completion = Promise.withResolvers<void>()

			// Give already settled slot promises a chance to enqueue before an idle completion.
			if (!this.scheduled) {
				let completion = this.completion

				queueMicrotask(() => {
					if (this.completion === completion && !this.scheduled) {
						UpdateQueue.whenComplete(() => {
							if (this.completion === completion && !this.scheduled) {
								this.finish()
							}
						})
					}
				})
			}
		}

		return this.completion.promise
	}

	/** Each pass yields to Lupos before moving to the next phase. */
	private flush() {
		if (!this.scheduled) {
			return
		}

		try {
			if (++this.passes > MAX_UPDATE_PASSES) {
				throw new Error('Paint updates did not settle. Check render and layout dependencies.')
			}

			throwPaintErrors(this.componentErrors, 'Failed to update paint components.')

			// Other completion callbacks may have queued observers before this one.
			if (!UpdateQueue.heap.isEmpty()) {
				UpdateQueue.whenComplete(() => this.flush())
				return
			}

			if (this.layoutDirty) {
				this.layoutDirty = false
				this.updateLayout()
			}
			else if (!this.hasPendingResources()) {
				this.commit()
				return
			}

			if (!this.scene.disposed) {
				UpdateQueue.whenComplete(() => this.flush())
			}
		}
		catch (error) {
			let completion = this.completion
			this.componentErrors.length = 0
			this.renderErrors.length = 0
			this.dependencies.clear()
			this.layoutDirty = true
			this.scheduled = false
			this.completion = null
			this.passes = 0

			this.onFailure?.(error)

			if (completion) {
				completion.reject(error)
			}
			else if (!this.onFailure) {
				throw error
			}
		}
	}

	/** A mask or pattern can itself depend on another content tree. */
	private hasPendingResources() {
		for (let resource of this.dependencies) {
			if (resource.pending) {
				return true
			}

			this.dependencies.delete(resource)
		}

		return false
	}

	/** Measure dirty branches bottom up, then arrange in current tree order. */
	private updateLayout() {
		let nodes = inTreeOrder(this.measurements)

		for (let i = nodes.length - 1; i >= 0; i--) {
			nodes[i].$measure()
			if (this.layoutInterrupted()) {
				return
			}
		}

		this.measurements.clear()

		// A child receiving a new allocation can join this pass ahead of its descendants.
		let heap = this.arranging = new MiniHeap<PaintGroup>(PaintNode.compareTreeOrder)
		
		for (let group of this.arrangements) {
			heap.add(group)
		}

		try {
			while (heap.size) {
				let group = this.activeGroup = heap.popHead()!
				if (this.arrangements.delete(group)) {
					group.$arrange()
				}

				if (this.layoutInterrupted()) {
					return
				}
			}
		}
		finally {
			this.arranging = null
			this.activeGroup = null
		}
	}

	/** Changes to layout inputs require a fresh measurement pass. */
	private layoutInterrupted() {
		return this.layoutDirty || this.scene.disposed
	}

	/** Resolve final bounds and inherited properties only where they changed. */
	private commit() {
		if (this.bounds.size) {
			let nodes = inTreeOrder(this.bounds)
			for (let i = nodes.length - 1; i >= 0; i--) {
				nodes[i].$updateBounds()
			}

			this.bounds.clear()
		}

		// Initial effects read settled bounds and may change their ancestors' visual bounds.
		if (this.scene.transitions.$prepare()) {
			UpdateQueue.whenComplete(() => this.flush())
			return
		}

		if (this.world.size) {
			this.updateWorld()
		}

		this.scheduled = false
		this.presentation.present(this.renderErrors)

		if (!UpdateQueue.heap.isEmpty()) {
			this.requestPaint()
		}

		if (!this.scheduled) {
			throwPaintErrors(this.renderErrors, 'Failed to render paint scene.')
			this.finish()
		}
	}

	/** An ancestor consumes nested dirty roots and carries their combined flags down. */
	private updateWorld() {
		let stack: PaintElement[] = []

		for (let root of inTreeOrder(this.world)) {
			if (!this.world.has(root)) {
				continue
			}

			stack.push(root)

			while (stack.length) {
				let node = stack.pop()!
				let inherited = this.presentation.flagsFor(node) & INHERITED
				node.$updateWorld(inherited)
				this.world.delete(node)

				if (!node.isGroup()) {
					continue
				}

				let children = node.children

				for (let i = children.length - 1; i >= 0; i--) {
					let child = children[i]
					this.presentation.mark(child, inherited)
					stack.push(child)
				}
			}
		}
	}

	/** Resolve waiters once all scene work has settled. */
	private finish() {
		this.passes = 0
		this.completion?.resolve()
		this.completion = null
	}

	/** Cancel the pending frame and release all references to the disconnected tree. */
	dispose() {
		this.finish()
		this.scheduled = false
		this.componentErrors.length = 0
		this.bounds.clear()
		this.world.clear()
		this.measurements.clear()
		this.arrangements.clear()
		this.renderErrors.length = 0
		this.dependencies.clear()
		this.presentation.dispose()
	}
}


/** Sort only affected nodes. Lupos creation IDs do not follow moves within a scene. */
function inTreeOrder<T extends PaintElement>(nodes: Set<T>): T[] {
	let batch = [...nodes]
	if (batch.length > 1) {
		batch.sort(PaintNode.compareTreeOrder)
	}

	return batch
}
