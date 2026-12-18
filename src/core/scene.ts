import {removePaintNode} from '../template/removal'
import {PaintSceneTransitions} from './scene-transitions'
import type {PaintElement} from './nodes/element'
import {PaintGroup} from './nodes/group'
import type {PaintNode} from './nodes/node'
import type {PaintDirty} from './dirty'
import {throwPaintErrors} from './presentation'
import type {PaintRenderer, PaintRendererOptions} from './renderer'
import {PaintSceneUpdater} from './scene-updater'


/** A live scene owns a stable root, an updater and an ordered collection of renderers. */
export class PaintScene {

	/** Components and primitives can be inserted directly under this root. */
	readonly root = new PaintGroup()

	/** @internal Coordinates invalidation and the frame lifecycle for this scene. */
	readonly $updater: PaintSceneUpdater

	/** Shared animation clock for every renderer of this scene. */
	readonly transitions = new PaintSceneTransitions(this)

	/** Replace the array only on membership changes so a pass can keep its original order. */
	private targets: readonly PaintRenderer[] = []

	/** Disposed scenes ignore already queued callbacks. */
	private closed = false

	constructor(renderer: PaintRenderer | readonly PaintRenderer[] | null = null, ...others: PaintRenderer[]) {
		let targets = renderer === null ? [] : 'render' in renderer ? [renderer] : renderer
		this.$updater = new PaintSceneUpdater(this)
		this.root.$connect(this)

		try {
			for (let target of [...targets, ...others]) {
				this.addRenderer(target)
			}
		}
		catch (error) {
			this.dispose()
			throw error
		}
	}

	/** Whether the scene has released its tree and renderers. */
	get disposed() {
		return this.closed
	}

	/** Walk the structural tree, including template comments. */
	walkNodes(): IterableIterator<PaintNode> {
		return this.walk(group => group.childNodes)
	}

	/** Walk elements in drawing order, skipping template markers. */
	walkElements(): IterableIterator<PaintElement> {
		return this.walk(group => group.children)
	}

	/** Keep just the active path, independent of the number of siblings. */
	private *walk<T extends PaintNode>(childrenOf: (group: PaintGroup) => readonly T[]): IterableIterator<PaintGroup | T> {
		if (this.closed) {
			return
		}

		yield this.root
		let stack = [childrenOf(this.root).values()]

		while (stack.length) {
			let next = stack[stack.length - 1].next()
			if (next.done) {
				stack.pop()
			}
			else {
				let node = next.value
				yield node

				if (node.isGroup()) {
					stack.push(childrenOf(node).values())
				}
			}
		}
	}

	/** Changes for this presentation. The values are flags, never copies of node properties. */
	get dirtyNodes(): ReadonlyMap<PaintElement, PaintDirty> {
		return this.$updater.dirtyNodes
	}

	/** Release renderer-owned resources for these nodes, including disconnected descendants. */
	get removedNodes(): ReadonlySet<PaintElement> {
		return this.$updater.removedNodes
	}

	/** Renderers in attachment order. The same instance can only be attached once. */
	get renderers(): readonly PaintRenderer[] {
		return this.targets
	}

	/** The first renderer, or null. Assigning this property selects a single target. */
	get renderer(): PaintRenderer | null {
		return this.targets[0] ?? null
	}

	set renderer(renderer: PaintRenderer | null) {
		if (renderer) {
			this.addRenderer(renderer)
		}
		else {
			this.ensureLive()
		}

		this.clearRenderers(renderer)
	}

	/** Schedule a full first draw for this renderer only. */
	addRenderer(renderer: PaintRenderer, options?: PaintRendererOptions) {
		this.ensureLive()

		if (!this.targets.includes(renderer)) {
			renderer.attach?.(this)
			this.targets = [...this.targets, renderer]
			this.$updater.rendererAdded(renderer, options)
		}
	}

	/** Request a frame for a renderer-local change without invalidating the scene. */
	invalidateRenderer(renderer: PaintRenderer) {
		if (this.targets.includes(renderer)) {
			this.$updater.requestRenderer(renderer)
		}
	}

	/** Detach and release this renderer without disturbing other targets. */
	removeRenderer(renderer: PaintRenderer) {
		if (this.targets.includes(renderer)) {
			this.targets = this.targets.filter(target => target !== renderer)
			this.$updater.rendererRemoved(renderer)
			renderer.clear()
		}
	}

	/** Release all other targets even if a renderer fails during cleanup. */
	private clearRenderers(keep: PaintRenderer | null) {
		let errors: unknown[] = []

		for (let renderer of this.targets) {
			if (renderer !== keep) {
				try {
					this.removeRenderer(renderer)
				}
				catch (error) {
					errors.push(error)
				}
			}
		}

		throwPaintErrors(errors, 'Failed to clear paint renderers.')
	}

	/** Add an initialized subtree. The same instance can later be moved or remounted. */
	mount(node: PaintNode) {
		this.ensureLive()
		this.root.appendChild(node)
	}

	/** Remove a subtree belonging to this scene. */
	unmount(node: PaintNode) {
		if (node.scene !== this || node === this.root) {
			throw new Error('The node must be mounted below this scene root.')
		}

		node.remove()
	}

	/** Play eligible leave bindings and wait for the final scene presentation. */
	async removeWithTransition(node: PaintNode) {
		if (node.scene !== this || node === this.root) {
			throw new Error('The node must be mounted below this scene root.')
		}

		await removePaintNode(node)
		await this.untilRendered()
	}

	/** Reject attempts to revive a disposed scene. */
	private ensureLive() {
		if (this.closed) {
			throw new Error('The scene has been disposed.')
		}
	}

	/** Wait for rendering, layout and the corresponding renderer changes. */
	untilRendered() {
		return this.$updater.untilRendered()
	}

	/** Disconnect every mounted subtree and release each renderer exactly once. */
	dispose() {
		if (this.closed) {
			return
		}

		this.closed = true
		this.transitions.enabled = false
		this.root.replaceChildren([])
		this.root.$disconnect()
		this.$updater.dispose()
		this.clearRenderers(null)
	}
}
