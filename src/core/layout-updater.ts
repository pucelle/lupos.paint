import {MiniHeap} from 'lupos'
import {INHERITED, MEASUREMENT_INPUTS, PaintDirty} from './dirty'
import type {PaintElement} from './nodes/element'
import type {PaintGroup} from './nodes/group'
import {PaintNode} from './nodes/node'
import type {PaintPresentation} from './presentation'
import type {PaintScene} from './scene'


/** Represents a scene's pending measurement, placement, and world transform updates. */
export class PaintLayoutUpdater {

	/** The scene whose disposal stops an interrupted layout pass. */
	private scene: PaintScene

	/** The presentation that collects both explicit and layout-induced changes. */
	private presentation: PaintPresentation

	/** Nodes whose natural bounds may have changed, including affected ancestors. */
	private measurements = new Set<PaintElement>()

	/** Valid only between a completed measurement and this pass's final bounds. */
	private measuredOrder: PaintElement[] | null = null

	/** Dirty groups, including those whose assigned size changed during placement. */
	private arrangements = new Set<PaintGroup>()

	/** Groups scheduled by a parent while it allocates its children. */
	private arranging: MiniHeap<PaintGroup> | null = null

	/** Parent currently assigning dimensions to children. */
	private activeGroup: PaintGroup | null = null

	/** Placement-only work, plus completed measurements waiting for final bounds. */
	private extraBounds = new Set<PaintElement>()

	/** Roots of subtrees with changed world properties. */
	private world = new Set<PaintElement>()

	/** Groups require inherited propagation. Leaf-only batches can drain directly. */
	private worldHasGroup = false

	/** Uniform transform batches can skip a second dirty-map lookup per leaf. */
	private worldFlags = PaintDirty.None

	/** Layout may need another pass if a hook changes an earlier input. */
	pending = false

	constructor(scene: PaintScene, presentation: PaintPresentation) {
		this.scene = scene
		this.presentation = presentation
	}

	/** Mark a node and schedule only the phases affected by the new flags. */
	invalidate(node: PaintElement, flags: PaintDirty) {
		if (flags & MEASUREMENT_INPUTS) {
			this.pending = true

			for (let current: PaintElement | null = node; current;) {
				let queued = this.measurements.has(current)
				let invalidatePlacement = !queued && (!this.extraBounds.size || !this.extraBounds.has(current))

				// A synchronous read can refill a queued ancestor's measurements.
				// A direct write must still propagate past a previously queued fixed frame.
				if (!current.$invalidateMeasurement(queued && current !== node, invalidatePlacement)) {
					break
				}

				this.measurements.add(current)

				if (invalidatePlacement && current !== node) {
					this.presentation.mark(current, PaintDirty.Layout)
				}

				if (current.isGroup()) {
					this.arrangements.add(current)
				}

				// A decoration may need a new allocation, but never changes the frame it fills.
				let parent: PaintGroup | null = current.parent
				if (parent && !parent.$measuresChild(current)) {
					this.arrangements.add(parent)
					this.markBounds(parent)
					break
				}

				if (current !== node && current.$layoutBoundary) {
					this.markBounds(parent)
					break
				}

				current = parent
			}
		}

		if (flags & INHERITED) {
			this.world.add(node)
			this.worldFlags |= flags & INHERITED
			this.worldHasGroup ||= node.isGroup()
		}

		// A layout offset changes ancestor bounds without changing natural sizes.
		if (flags & PaintDirty.Transform && !(flags & MEASUREMENT_INPUTS)) {
			let parent = node.parent
			parent?.$invalidateChildBlock(node, false)
			this.markBounds(parent)
		}
	}

	/** Placement can change the enclosing bounds even across a fixed layout boundary. */
	private markBounds(node: PaintElement | null) {
		while (node && !this.measurements.has(node) && !this.extraBounds.has(node)) {
			this.extraBounds.add(node)
			node.parent?.$invalidateChildBlock(node, false)
			this.presentation.mark(node, PaintDirty.Layout)
			node = node.parent
		}
	}

	/** Schedule allocation-dependent work without restarting natural measurement. */
	arrange(node: PaintElement) {
		this.markBounds(node)

		if (node.isGroup() && !this.arrangements.has(node)) {
			this.arrangements.add(node)

			if (this.activeGroup && this.activeGroup === node.parent) {
				this.arranging ??= new MiniHeap<PaintGroup>(PaintNode.compareTreeOrder)
				this.arranging.add(node)
			}
			else {
				this.pending = true
			}
		}
	}

	/** Discards pending layout work from the node's previous scene attachment. */
	detach(node: PaintElement) {
		this.measuredOrder = null
		this.measurements.delete(node)

		if (node.isGroup()) {
			this.arrangements.delete(node)
		}

		this.extraBounds.delete(node)
		this.world.delete(node)
	}

	/** Measure dirty branches bottom up, then arrange in current tree order. */
	update() {
		this.pending = false
		this.measuredOrder = null
		let nodes = measurementOrder(this.measurements)

		for (let i = nodes.length - 1; i >= 0; i--) {
			nodes[i].$measure()

			if (this.layoutInterrupted()) {
				return
			}
		}

		// Hand the measured set to placement. Only merge work that bypassed measurement.
		let extras = this.extraBounds
		this.extraBounds = this.measurements
		this.measurements = extras

		if (extras.size) {
			for (let node of extras) {
				this.extraBounds.add(node)
			}

			extras.clear()
		}

		this.measuredOrder = nodes

		// Most groups are known up front. Only new allocations need a priority queue.
		let initial = this.arrangementOrder(nodes)
		let index = 0

		try {
			while (index < initial.length || this.arranging?.size) {
				let group = initial[index]
				let next = this.arranging?.getHead()
				
				if (next && (!group || PaintNode.compareTreeOrder(next, group) < 0)) {
					group = this.arranging!.popHead()!
				}
				else {
					index++
				}

				this.activeGroup = group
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

	/** Measured groups already have preorder. Extra allocation work can introduce other groups. */
	private arrangementOrder(nodes: PaintElement[]): PaintGroup[] {
		if (this.arrangements.size > 1) {
			let groups = nodes.filter((node): node is PaintGroup => node.isGroup())
			if (groups.length === this.arrangements.size) {
				return groups
			}
		}

		return inTreeOrder(this.arrangements)
	}

	/** Changes to layout inputs require a fresh measurement pass. */
	private layoutInterrupted(): boolean {
		return this.pending || this.scene.disposed
	}

	/** Updates the final child bounds before transitions are prepared. */
	updateBounds() {
		let nodes = this.measuredOrder
		this.measuredOrder = null
		
		if (this.extraBounds.size) {

			// Placement may add bounds-only work even across a fixed frame.
			if (!nodes || nodes.length !== this.extraBounds.size) {
				nodes = inTreeOrder(this.extraBounds)
			}

			for (let i = nodes.length - 1; i >= 0; i--) {
				nodes[i].$updateBounds()
			}

			this.extraBounds.clear()
		}
	}

	/** An ancestor consumes nested dirty roots and carries their combined flags down. */
	updateWorld() {
		if (!this.world.size) {
			return
		}

		let transformsOnly = this.worldFlags === PaintDirty.Transform
		this.worldFlags = PaintDirty.None

		if (!this.worldHasGroup) {
			let leaves = inTreeOrder(this.world)
			this.world.clear()

			for (let leaf of leaves) {
				if (leaf.scene === this.scene) {
					leaf.$updateWorld(
						transformsOnly
							? PaintDirty.Transform
							: this.presentation.flagsFor(leaf) & INHERITED
					)
				}
			}
			return
		}

		this.worldHasGroup = false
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

	/** Releases references to all branches with pending layout work. */
	clear() {
		this.pending = false
		this.measuredOrder = null
		this.extraBounds.clear()
		this.worldHasGroup = false
		this.worldFlags = PaintDirty.None
		this.world.clear()
		this.measurements.clear()
		this.arrangements.clear()
	}
}


/** A changed leaf usually immediately precedes its parent. Repair short inversions in one pass. */
function measurementOrder(nodes: Set<PaintElement>): PaintElement[] {
	let batch = [...nodes]

	for (let i = 1; i < batch.length; i++) {
		let node = batch[i]
		let j = i

		while (j && PaintNode.compareTreeOrder(batch[j - 1], node) > 0) {
			if (i - j === 2) {

				// Reversed writes and deep branches benefit from the native adaptive sort.
				batch[j] = node
				return batch.sort(PaintNode.compareTreeOrder)
			}

			batch[j] = batch[j - 1]
			j--
		}
		batch[j] = node
	}

	return batch
}


/** Sort only affected nodes. Lupos creation IDs do not follow moves within a scene. */
function inTreeOrder<T extends PaintElement>(nodes: Set<T>): T[] {
	let batch = [...nodes]
	if (batch.length > 1) {
		batch.sort(PaintNode.compareTreeOrder)
	}

	return batch
}
