import {PaintResourceFlags} from '../core/paint-types'
import {PaintGroup, PaintNode, PaintResource, PaintScene} from '../core'


/** An isolated subtree with one shared layout, regardless of the number of consumers. */
export abstract class ContentResource extends PaintResource {

	/** Shared resource category. */
	override get resourceFlags(): PaintResourceFlags {
		return PaintResourceFlags.Content
	}

	/** Content stays intact between uses, outside the visible scene. */
	override readonly content = new PaintGroup()

	/** Active only while at least one element uses this resource. */
	private tree: PaintScene | null = null

	constructor(...nodes: PaintNode[]) {
		super()
		this.own(this.content)
		this.content.append(...nodes)
	}

	/** Wait for layout in the isolated scene before sampling this resource. */
	override get pending(): boolean {
		return this.tree?.$updater.pending ?? false
	}

	/** @internal Keep content out of the normal drawing tree. */
	override $canMount(parent: PaintGroup): boolean {
		return this.tree?.root === parent
	}

	/** Connect observers, nested resources and images on the first live reference. */
	protected override onFirstUse() {
		this.tree = new PaintScene()
		this.tree.$updater.onSchedule = () => this.invalidate()
		this.tree.$updater.onFailure = error => this.fail(error)
		this.tree.mount(this.content)

		// Sources can directly created without attaching to scene.
		// So here it ensure resource components get connected.
		for (let child of this.content.children) {
			if (child.isComponent() && this.tree && child.scene === this.tree) {
				this.tree.connectComponent(child)
			}
		}
	}

	/** Disconnect the subtree while preserving the authored children. */
	protected override onLastUse() {
		this.tree!.dispose()
		this.tree = null
	}
}
