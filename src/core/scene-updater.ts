import {PaintGeometryChanges} from './geometry-changes'
import {UpdateQueue} from 'lupos'
import {INHERITED, MEASUREMENT_INPUTS, PaintDirty} from './dirty'
import {PaintLayoutUpdater} from './layout-updater'
import type {PaintElement} from './nodes/element'
import type {PaintNode} from './nodes/node'
import {PaintPresentation, throwPaintErrors} from './presentation'
import type {PaintRenderer, PaintRendererOptions} from './renderer'
import type {PaintResource} from './resource'
import type {PaintScene} from './scene'


/** Bound feedback between rendering, layout hooks and reactive setters. */
const MAX_UPDATE_PASSES = 100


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

	/** Observed geometry is published between world propagation and presentation. */
	readonly geometry = new PaintGeometryChanges()

	/** The layout updater that tracks geometry changes in this scene. */
	private layout: PaintLayoutUpdater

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
		this.layout = new PaintLayoutUpdater(scene, this.presentation)
	}

	/** Whether this scene still has layout or presentation work. */
	get pending(): boolean {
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

		// Direct measurement inputs also dirty the final layout of this element.
		this.presentation.mark(node, flags & MEASUREMENT_INPUTS ? flags | PaintDirty.Layout : flags)
		this.layout.invalidate(node, flags)
		this.requestPaint()
	}

	/** Schedule allocation-dependent work without restarting natural measurement. */
	arrange(node: PaintElement) {
		if (!this.scene.disposed) {
			this.layout.arrange(node)
			this.requestPaint()
		}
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
		this.geometry.detach(node)
		this.layout.detach(node)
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
			UpdateQueue.whenComplete(this.flush)
		}
	}

	/** Resolve after the final pass, or reject if the frame cannot settle. */
	untilRendered() {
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
	private flush = () => {
		if (!this.scheduled) {
			return
		}

		try {
			if (++this.passes > MAX_UPDATE_PASSES) {
				let last = this.geometry.lastChange
				let detail = last ? ' Last geometry change: ' + last : ''
				throw new Error('Paint updates did not settle. Check render and layout dependencies.' + detail)
			}

			throwPaintErrors(this.componentErrors, 'Failed to update paint components.')

			// Other completion callbacks may have queued observers before this one.
			if (UpdateQueue.hasPendingUpdates) {
				UpdateQueue.whenComplete(this.flush)
				return
			}

			if (this.layout.pending) {
				this.layout.update()
			}
			else if (!this.hasPendingResources()) {
				this.commit()
				return
			}

			if (!this.scene.disposed) {
				UpdateQueue.whenComplete(this.flush)
			}
		}
		catch (error) {
			this.fail(error)
		}
	}

	/** Releases the failed frame so the next request can retry any interrupted layout. */
	private fail(error: unknown) {
		let completion = this.completion
		this.componentErrors.length = 0
		this.renderErrors.length = 0
		this.dependencies.clear()
		this.layout.pending = true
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

	/** A mask or pattern can itself depend on another content tree. */
	private hasPendingResources(): boolean {
		for (let resource of this.dependencies) {
			if (resource.pending) {
				return true
			}

			this.dependencies.delete(resource)
		}

		return false
	}

	/** Resolve final bounds and inherited properties only where they changed. */
	private commit() {
		this.layout.updateBounds()

		// Initial effects read settled bounds and may change their ancestors' visual bounds.
		if (this.scene.transitions.$prepare()) {
			UpdateQueue.whenComplete(this.flush)
			return
		}

		this.layout.updateWorld()
		this.geometry.publish()

		// Geometry consumers can change the tree. Keep this presentation open until they settle.
		if (UpdateQueue.hasPendingUpdates || this.layout.pending || this.hasPendingResources()) {
			UpdateQueue.whenComplete(this.flush)
			return
		}

		this.scheduled = false
		this.presentation.present(this.renderErrors)

		if (UpdateQueue.hasPendingUpdates) {
			this.requestPaint()
		}

		if (!this.scheduled) {
			throwPaintErrors(this.renderErrors, 'Failed to render paint scene.')
			this.finish()
		}
	}

	/** Resolve waiters once all scene work has settled. */
	private finish() {
		this.geometry.resetDiagnostic()
		this.passes = 0
		this.completion?.resolve()
		this.completion = null
	}

	/** Cancel the pending frame and release all references to the disconnected tree. */
	dispose() {
		this.finish()
		this.scheduled = false
		this.componentErrors.length = 0
		this.geometry.clear()
		this.layout.clear()
		this.renderErrors.length = 0
		this.dependencies.clear()
		this.presentation.dispose()
	}
}


/** Reports an update error to the node's scene. Rethrows the error if the node is detached. */
export function reportUpdateError(node: PaintNode, error: unknown) {
	let scene = node.scene
	if (!scene) {
		throw error
	}

	scene.$updater.componentFailed(error)
}
