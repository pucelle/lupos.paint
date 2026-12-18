import type {PaintGraphic} from './nodes/graphic'
import {PaintNode} from './nodes/node'
import type {PaintScene} from './scene'


/** Scheduling policy for a single attachment to a scene. */
export interface PaintRendererOptions {

	/** Hold the previous frame until all scene transitions and their removals settle. */
	deferDuringTransitions?: boolean
}


/** A renderer reads live nodes synchronously after the scene has settled. */
export interface PaintRenderer {

	/** Bind a renderer that can request its own frames, even before the first draw. */
	attach?(scene: PaintScene): void

	/** @internal Stop input against a held presentation. */
	$deferInput?(): void

	/** Iterate scene.walkElements() for a full draw or process dirtyNodes and removedNodes. */
	render(scene: PaintScene): void

	/** Release resources when this renderer is detached or the scene is disposed. */
	clear(): void
}

/** Test history stores only graphic identities, so removed nodes can be collected. */
export interface MemoryRenderRecord {

	/** Graphics affected by the presentation, in drawing order. */
	readonly changed: readonly number[]

	/** Graphics disconnected since the previous presentation. */
	readonly removed: readonly number[]
}


/** Inspect live graphics and record operations without copying their properties. */
export class MemoryRenderer implements PaintRenderer {

	/** Source of the current drawing order. */
	private scene: PaintScene | null = null

	/** Local history IDs allow disconnected graphics to be collected. */
	private graphicIds = new WeakMap<PaintGraphic, number>()

	/** Next unused ID for this renderer. */
	private nextGraphicId = 1

	/** Graphic operations recorded since attachment. */
	readonly frames: MemoryRenderRecord[] = []

	/** Read visible graphic instances in drawing order on demand. */
	get items(): PaintGraphic[] {
		let graphics: PaintGraphic[] = []
		if (this.scene) {
			for (let node of this.scene.walkElements()) {
				if (node.isGraphic() && node.worldVisible) {
					graphics.push(node)
				}
			}
		}

		return graphics
	}

	/** Get the ID used for a graphic in this renderer's frame history. */
	getGraphicId(graphic: PaintGraphic): number {
		let id = this.graphicIds.get(graphic)
		if (id === undefined) {
			id = this.nextGraphicId++
			this.graphicIds.set(graphic, id)
		}

		return id
	}

	/** Record the identities touched by this pass. */
	render(scene: PaintScene) {
		this.scene = scene
		let changed: PaintGraphic[] = []
		let removed: number[] = []

		for (let node of scene.dirtyNodes.keys()) {
			if (node.isGraphic()) {
				changed.push(node)
			}
		}

		for (let node of scene.removedNodes) {
			if (node.isGraphic()) {
				removed.push(this.getGraphicId(node))
			}
		}

		if (changed.length > 1) {
			changed.sort(PaintNode.compareTreeOrder)
		}

		this.frames.push({
			changed: changed.map(node => this.getGraphicId(node)),
			removed,
		})
	}

	/** Drop the scene reference and its test history. */
	clear() {
		this.scene = null
		this.frames.length = 0
	}
}
