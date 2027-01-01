import {forgetPaintRemoval, isLeaving} from '../../transitions/removal'
import {type EditRecord, EditType, trackGetOne} from 'lupos'
import {Box, ListUtils} from 'ff-kit'
import type {LayoutOptions} from '../layout-options'
import {PaintDirty} from '../dirty'
import type {PaintScene} from '../scene'
import {PaintResource} from '../resource'
import {ChildBlocks, MIN_BLOCK_CHILDREN} from './child-blocks'
import {PaintElement} from './element'
import {PaintNode, PaintNodeType} from './node'
import {reconcileNodes, sameItems} from './reconcile'
import {NotificationKey} from '../notification-keys'


/** Represents a range's current and settled bounds, which coincide until a child moves temporarily. */
class PlacedBounds {

	/** The combined bounds including temporary offsets, or `null` for an empty extent. */
	box: Box | null = null

	/** The settled bounds, or `undefined` while they match the current bounds. */
	target: Box | null | undefined

	/** Merge a cached range or accumulate a child directly into the current extents. */
	add(current: Readonly<Box> | null, settled: Readonly<Box> | null, child?: PaintElement) {
		if (this.target === undefined && (current !== settled || child?.$hasMotion)) {
			this.target = this.box?.clone() ?? null
		}

		if (this.target !== undefined && settled) {
			this.target = this.extend(this.target, settled, child, true)
		}
		if (current) {
			this.box = this.extend(this.box, current, child, false)
		}
	}

	/** Cached boxes are already in parent space and must remain immutable. */
	private extend(box: Box | null, source: Readonly<Box>, child: PaintElement | undefined, target: boolean): Box {
		if (child) {
			return (box ?? Box.empty()).unionTransformedBoxSelf(source, child.$boundsTransform(target))
		}
		else {
			return box ? box.unionSelf(source) : source.clone()
		}
	}
}


/** A container with structural children for templates and element children for layout. */
export class PaintGroup<E = {}> extends PaintElement<E> {

	/** Components retain group behavior and report their own kind. */
	override get nodeType(): PaintNodeType.Group | PaintNodeType.Component {
		return PaintNodeType.Group
	}

	/** The only authoritative list, including template markers. */
	private nodes: PaintNode[] = []

	/** Number of structural nodes to skip during layout. */
	private markerCount = 0

	/** Cached only for mixed lists, until the element order changes. */
	private elements: PaintElement[] | null = null

	/** Attaches the children still in the group. A hook can remove siblings or the entire group. */
	protected override attachChildren(scene: PaintScene) {
		for (let child of [...this.nodes]) {
			if (this.scene !== scene) {
				break
			}
			if (child.parent === this) {
				child.$attach(scene)
			}
		}
	}

	/** Detaches the group's children and removes any that are still leaving. */
	protected override detachChildren() {
		for (let child of [...this.nodes]) {
			if (child.parent !== this) {
				continue
			}

			if (isLeaving(child)) {
				child.remove()
			}
			else {
				child.$detach()
			}
		}
	}

	/** All child nodes, including template markers. */
	override get childNodes(): readonly PaintNode[] {
		return this.nodes
	}

	/** The direct elements in layout order, excluding template markers. */
	get children(): readonly PaintElement[] {
		if (!this.markerCount) {
			return this.nodes as PaintElement[]
		}

		return this.elements ??= this.nodes.filter(node => node.isElement())
	}

	/** First structural child, if any. */
	get firstChild(): PaintNode | null {
		return this.childNodes[0] ?? null
	}

	/** Last structural child, if any. */
	get lastChild(): PaintNode | null {
		return this.childNodes.at(-1) ?? null
	}

	/** Append nodes in the supplied order. */
	append(...nodes: PaintNode[]) {
		this.$insertNodes(nodes, null)
	}

	/** Insert nodes before the first remaining child. */
	prepend(...nodes: PaintNode[]) {
		this.$insertNodes(nodes, this.nodes[0] ?? null)
	}

	/** @internal Retain a stable insertion point even if moving the reference itself. */
	$insertNodes(nodes: readonly PaintNode[], before: PaintNode | null) {
		if (nodes.length === 1) {
			this.insertBefore(nodes[0], before)
			return
		}

		for (let node of nodes) {
			this.validateChild(node)
		}

		if (before && nodes.includes(before)) {
			let moving = new Set(nodes)
			
			do {
				before = before.nextSibling
			} while (before && moving.has(before))
		}

		for (let node of nodes) {
			this.insertBefore(node, before)
		}
	}

	/** Append a node or move it to the end of the current list. */
	appendChild(child: PaintNode) {
		this.insertBefore(child, null)
	}

	/**
	 * Inserts a child before the specified node, or appends it for `null`.
	 * Moves within a scene preserve attachment.
	 */
	insertBefore(child: PaintNode, before: PaintNode | null) {
		if (before && before.parent !== this) {
			throw new Error('The reference node must be a direct child.')
		}

		this.validateChild(child)
		let previous = child.parent
		if (child.scene !== this.scene) {
			child.$detach()
		}
		else if (forgetPaintRemoval(child) && child.scene && child.isElement()) {
			child.invalidate(PaintDirty.Interaction)
		}

		let oldIndex = -1
		if (previous) {
			oldIndex = previous.$childIndex(child)
			let next = previous.nodes[oldIndex + 1] ?? null
			if (previous === this && (before === child || before === next)) {
				return
			}

			previous.nodes.splice(oldIndex, 1)
			if (previous !== this) {
				previous.childLeft(child)
			}
		}

		let index = before ? this.$childIndex(before) : this.nodes.length
		let parentChanged = previous !== this
		let element = child.isElement() ? child : null
		let visualChange = parentChanged || (element && this.crossesElement(oldIndex, index))

		if (!element && parentChanged) {
			this.markerCount++

			// Keep previously returned element lists free of markers.
			if (this.markerCount === 1) {
				this.elements = this.nodes as PaintElement[]
				this.nodes = this.nodes.slice()
			}
		}

		this.nodes.splice(index, 0, child)
		child.$setParent(this, index)

		if (element && visualChange) {
			this.elementsChanged(parentChanged || this.markerCount ? undefined : oldIndex, index)

			if (this.scene && child.scene === this.scene) {
				this.scene.$updater.move(element, parentChanged)
			}
		}

		if (this.scene && !child.scene) {
			child.$attach(this.scene)
		}
	}

	/**
	 * Reorders a verified set of rows in place without detaching their children.
	 * @internal
	 */
	$reorderRows(start: number, next: readonly PaintElement[], edits: readonly EditRecord[]) {
		PaintNode.$reorderSiblings(this.nodes, start, next)
		let updater = this.scene?.$updater

		for (let edit of edits) {
			if (edit.type === EditType.Move) {
				let child = next[edit.toIndex]
				updater?.move(child, false)
			}
		}

		this.elementsChanged()
	}

	/** Rejects cycles, scene roots, and moves during detachment. */
	private validateChild(child: PaintNode) {
		if (child.$detaching || this.$detaching) {
			throw new Error('Cannot insert a node during detachment.')
		}

		if (child.scene?.root === child) {
			throw new Error('A scene root cannot become a child.')
		}

		if (child.isElement()) {
			PaintResource.$checkForCycles(this, child)
		}
	}

	/** @internal Sparse sibling keys allow binary lookup without caching array indices. */
	$childIndex(child: PaintNode): number {
		let last = this.nodes.length - 1
		
		if (this.nodes[0] === child) {
			return 0
		}
		else if (this.nodes[last] === child) {
			return last
		}

		return ListUtils.binaryFindLowerInsertIndex(this.nodes, child, PaintNode.compareTreeOrder)
	}

	/** Moving across markers alone leaves the visual order unchanged. */
	private crossesElement(from: number, to: number): boolean {
		if (Math.abs(from - to) > this.markerCount) {
			return true
		}

		let end = Math.max(from, to)
		for (let i = Math.min(from, to); i < end; i++) {
			if (this.nodes[i].isElement()) {
				return true
			}
		}

		return false
	}

	/** The cached natural bounds, which can become stale independently of the arranged bounds. */
	private naturalBlocks?: ChildBlocks<Box | null>
	private placedBlocks?: ChildBlocks<PlacedBounds>

	/** Natural and placed writes usually touch the same contiguous range. */
	private recentBlock = 0

	/**
	 * Invalidates the block containing the child.
	 * Structural markers have no block.
	 * @internal
	 */
	$invalidateChildBlock(child: PaintElement, natural: boolean, both = false) {
		let blocks = natural ? this.naturalBlocks : this.placedBlocks
		if (blocks) {
			let companion = both ? this.placedBlocks : undefined
			this.recentBlock = blocks.invalidateChild(this.children, child, this.recentBlock, companion)
		}
		else if (both && this.placedBlocks) {
			this.recentBlock = this.placedBlocks.invalidateChild(this.children, child, this.recentBlock)
		}
	}

	/** Forget the filtered view and update the group's layout. */
	protected elementsChanged(from?: number, to?: number) {
		if (from !== undefined && to !== undefined) {
			this.naturalBlocks?.invalidateRange(from, to)
			this.placedBlocks?.invalidateRange(from, to)
		}
		else {
			this.naturalBlocks = undefined
			this.placedBlocks = undefined
		}

		this.elements = null
		this.invalidate(PaintDirty.Structure)
	}

	/** Detach a child and stop updates for its entire subtree. */
	removeChild(child: PaintNode) {
		if (child.parent !== this) {
			throw new Error('The node must be a direct child.')
		}

		if (child.$detaching) {
			return
		}

		child.$detach()
		this.nodes.splice(this.$childIndex(child), 1)
		child.$setParent(null)
		this.childLeft(child)
	}

	/** Release placement only when a child actually leaves its parent. */
	private childLeft(child: PaintNode) {
		if (child.isElement()) {
			child.$resetLayout()
			this.elementsChanged()
		}
		else if (--this.markerCount === 0) {
			this.elements = null
		}
	}

	/** Reconcile a render result by node identity, retaining moved children. */
	replaceChildren(children: readonly PaintNode[]) {
		if (sameItems(this.nodes, children)) {
			return
		}

		let next = [...children]
		if (next.length > 1 && new Set(next).size !== next.length) {
			throw new Error('A child can only occur once in a render result.')
		}

		// Validate all children before a removal can trigger a detach callback.
		for (let child of next) {
			this.validateChild(child)
		}

		reconcileNodes(this, this.nodes.slice(), next, null)
	}

	/** @internal Forward new instructions only to the direct parent. */
	$layoutOptionsChanged(child: PaintElement, previous: LayoutOptions | null, current: LayoutOptions | null) {
		this.onChildLayoutOptionsChanged(child, previous, current)
	}

	/** Plain groups preserve authored coordinates and ignore layout options. */
	protected onChildLayoutOptionsChanged(
		_child: PaintElement,
		_previous: Readonly<LayoutOptions> | null,
		_current: Readonly<LayoutOptions> | null
	) {}

	/** @internal Plain groups measure all children, even those with layout instructions. */
	$measuresChild(_child: PaintElement): boolean {
		return true
	}

	/** Group and custom layout extents include authored translations by default. */
	protected get measuresTranslations(): boolean {
		return true
	}

	/** @internal Transforms affect the parent footprint without changing the child's local measurement. */
	$childTransformChanged(child: PaintElement, translationOnly: boolean) {
		if (!this.$measuresChild(child)) {
			if (!translationOnly) {
				this.invalidateArrangement()
			}
		}
		else if (!translationOnly || this.measuresTranslations) {
			this.$invalidateChildBlock(child, true)

			if (this.$layoutBoundary) {
				this.$invalidateMeasurement()
				this.invalidateArrangement()
			}
			else if (!(this.pendingMeasurementInputs & PaintDirty.Layout)) {
				this.invalidateLayout()
			}
		}
	}

	/** Natural bounds exclude layout offsets assigned by this group. */
	protected override measure(): Box | null {
		return this.childBounds()
	}

	/** @internal Arrange parents first so each child can use its assigned space. */
	$arrange() {
		this.arrange()
	}

	/** Layout components override this to place their direct children. */
	protected arrange() {}

	/** @internal Collect final bounds after descendants have been placed. */
	override $updateBounds() {
		this.updateGroupBounds(this.children.length ? null : this.measuredBox)
	}

	/** Target union is shared with local bounds until a descendant has temporary placement. */
	private targetBounds: Box | null = null

	/** @internal Read the last settled child union outside dependency tracking. */
	override get $targetLocalBox(): Box | null {
		return this.targetBounds
	}

	override get targetLocalBox(): Readonly<Box> | null {
		trackGetOne(this, NotificationKey.TargetLocalBox)
		return this.targetBounds
	}

	/** Include the frame in both unions. Only animated branches need a second accumulation. */
	protected updateGroupBounds(frame: Readonly<Box> | null) {
		let children = this.children

		// The settled single-child box can be shared without a temporary union.
		let single = !frame && children.length === 1 ? children[0] : null
		let source = single?.$localBox
		if (single && source && canShareBounds(single, source) && single.$matchesMeasurement) {
			this.commitBounds(source as Box, undefined)
		}
		else {
			let bounds = new PlacedBounds()
			bounds.box = frame?.clone() ?? null

			if (children.length < MIN_BLOCK_CHILDREN) {
				placeRange(children, 0, children.length, bounds)
			}
			else {
				let blocks = this.placedBlocks ??= new ChildBlocks<PlacedBounds>(children.length)
				let natural = frame ? undefined : this.naturalBlocks

				let ranges = blocks.update((start, end) => {
					let range = new PlacedBounds()
					let cached = natural?.getCached(start)

					if (cached !== undefined && matchesMeasurement(children, start, end)) {
						range.box = cached
						return range
					}
					else {
						return placeRange(children, start, end, range)
					}
				})

				for (let i = 0; i < ranges.length; i++) {
					let range = ranges[i]!
					bounds.add(range.box, range.target === undefined ? range.box : range.target)
				}
			}

			this.commitBounds(bounds.box, bounds.target)
		}
	}

	/** Reuse equal snapshots for both displayed and settled child extents. */
	private commitBounds(box: Box | null, target: Box | null | undefined) {
		// Rejoin the existing target snapshot as the last temporary offset disappears.
		if (this.targetBounds !== this.bounds && box && this.targetBounds?.equals(box)) {
			box = this.targetBounds
		}

		this.setBounds(box)

		if (target === undefined || target && this.bounds && target.equals(this.bounds)) {
			target = this.bounds
		}

		if (this.targetBounds !== target && !(this.targetBounds && target && this.targetBounds.equals(target))) {
			this.geometryChanged(NotificationKey.TargetLocalBox, this.targetBounds)
			this.targetBounds = target
		}
	}

	/** Combine children in this node's coordinate system. */
	protected childBounds(): Box | null {
		let children = this.children
		if (children.length === 1) {
			let child = children[0]
			let box = child.measuredBox

			if (box && canShareBounds(child, box)) {
				// A custom measure() may expand the returned union in place.
				return box.clone()
			}
		}

		if (children.length < MIN_BLOCK_CHILDREN) {
			return measureRange(children, 0, children.length)
		}

		let blocks = this.naturalBlocks ??= new ChildBlocks<Box | null>(children.length)
		return ChildBlocks.union(blocks.update((start, end) => measureRange(children, start, end)))
	}
}


/** Even identity transforms must normalize negative dimensions. */
function canShareBounds(child: PaintElement, box: Readonly<Box>): boolean {
	return box.width >= 0 && box.height >= 0 && child.$authoredTransform.isI()
}


/** Inspect only the dirty placement block. A single offset requires both unions to be checked. */
function matchesMeasurement(children: readonly PaintElement[], start: number, end: number): boolean {
	for (let i = start; i < end; i++) {
		if (!children[i].$matchesMeasurement) {
			return false
		}
	}
	return true
}


/**
 * Returns the current and settled bounds of a range.
 * Only the current bounds include temporary transforms.
 */
function placeRange(
	children: readonly PaintElement[],
	start: number,
	end: number,
	bounds: PlacedBounds
): PlacedBounds {
	for (let i = start; i < end; i++) {
		let child = children[i]
		bounds.add(child.$localBox, child.$targetLocalBox, child)
	}
	return bounds
}


/** Returns the natural bounds of a range before placement, allocation, and transitions. */
function measureRange(children: readonly PaintElement[], start: number, end: number): Box | null {
	let box: Box | null = null

	for (let i = start; i < end; i++) {
		let child = children[i]
		let bounds = child.measuredBox
		if (bounds) {
			box ??= Box.empty()
			box.unionTransformedBoxSelf(bounds, child.$authoredTransform)
		}
	}
	return box
}
