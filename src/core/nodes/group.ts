import {resumePaintNode} from '../../template/removal'
import {Box, ListUtils} from 'ff-kit'
import type {LayoutOptions} from '../layout-options'
import {PaintDirty} from '../dirty'
import {checkResourceCycle} from '../resource'
import {PaintElement} from './element'
import {PaintNode, PaintNodeType} from './node'


/** A container with structural children for templates and element children for layout. */
export class PaintGroup<E = any> extends PaintElement<E> {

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

	/** All child nodes, including template markers. */
	override get childNodes(): readonly PaintNode[] {
		return this.nodes
	}

	/** Layout never counts a comment as a child or as a gap between items. */
	get children(): readonly PaintElement[] {
		if (!this.markerCount) {
			return this.nodes as PaintElement[]
		}

		return this.elements ??= this.nodes.filter(node => node.isElement())
	}

	/** First structural child, if any. */
	get firstChild(): PaintNode | null {
		return this.nodes[0] ?? null
	}

	/** Last structural child, if any. */
	get lastChild(): PaintNode | null {
		return this.nodes.at(-1) ?? null
	}

	/** Whether the node is this group or one of its descendants. */
	contains(node: PaintNode): boolean {
		for (let current: PaintNode | null = node; current; current = current.parent) {
			if (current === this) {
				return true
			}
		}

		return false
	}

	/** Append nodes in the supplied order. */
	append(...nodes: PaintNode[]) {
		this.$insertNodes(nodes, null)
	}

	/** Insert nodes before the first remaining child. */
	prepend(...nodes: PaintNode[]) {
		this.$insertNodes(nodes, this.firstChild)
	}

	/** @internal Retain a stable insertion point even if moving the reference itself. */
	$insertNodes(nodes: readonly PaintNode[], before: PaintNode | null) {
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

	/** Move a node without disconnecting it when both parents share a scene. */
	insertBefore(child: PaintNode, before: PaintNode | null) {
		if (before && before.parent !== this) {
			throw new Error('The reference node must be a direct child.')
		}

		this.validateChild(child)
		let previous = child.parent
		if (child.scene !== this.scene) {
			child.$disconnect()
		}
		else {
			resumePaintNode(child)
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
			this.elementsChanged()
			if (this.scene && child.scene === this.scene) {
				this.scene.$updater.move(element, parentChanged)
			}
		}

		if (this.scene && !child.scene) {
			child.$connect(this.scene)
		}
	}

	/** Reject cycles, scene roots and moves during disconnect callbacks. */
	private validateChild(child: PaintNode) {
		if (child.$disconnecting || this.$disconnecting) {
			throw new Error('Cannot insert a node during disconnection.')
		}

		if (child.scene?.root === child) {
			throw new Error('A scene root cannot become a child.')
		}

		if (child.isGroup() && child.contains(this)) {
			throw new Error('A node cannot contain itself or its ancestor.')
		}

		if (child.isElement()) {
			checkResourceCycle(this, child)
		}
	}

	/** @internal Sparse sibling keys allow binary lookup without caching array indices. */
	$childIndex(child: PaintNode) {
		return ListUtils.binaryFindLowerInsertIndex(this.nodes, child, PaintNode.compareTreeOrder)
	}

	/** Moving across markers alone leaves the visual order unchanged. */
	private crossesElement(from: number, to: number) {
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

	/** Forget the filtered view and update the group's layout. */
	private elementsChanged() {
		this.elements = null
		this.invalidate(PaintDirty.Structure)
	}

	/** Detach a child and stop updates for its entire subtree. */
	removeChild(child: PaintNode) {
		if (child.parent !== this) {
			throw new Error('The node must be a direct child.')
		}

		if (child.$disconnecting) {
			return
		}

		child.$disconnect()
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
		let next = new Set(children)
		if (next.size !== children.length) {
			throw new Error('A child can only occur once in a render result.')
		}

		for (let child of next) {
			this.validateChild(child)
		}

		for (let child of [...this.nodes]) {
			if (!next.has(child)) {
				this.removeChild(child)
			}
		}

		let index = 0
		for (let child of next) {
			let before = this.nodes[index++] ?? null
			if (child !== before) {
				this.insertBefore(child, before)
			}
		}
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

	/** Natural bounds exclude layout offsets assigned by this group. */
	protected override measure(): Box | null {
		return this.childBounds(false)
	}

	/** @internal Arrange parents first so each child can use its assigned space. */
	$arrange() {
		this.arrange()
	}

	/** Layout components override this to place their direct children. */
	protected arrange() {}

	/** @internal Collect final bounds after descendants have been placed. */
	override $updateBounds() {
		this.bounds = this.children.length ? this.childBounds(true) : this.measuredBox
	}

	/** Combine children in this node's coordinate system. */
	protected childBounds(arranged: boolean): Box | null {
		let box: Box | null = null

		for (let child of this.children) {
			let bounds = arranged ? child.localBox : child.measuredBox
			if (bounds) {
				let transform = arranged ? child.$placedTransform() : child.transform
				let childBox = transform.transformBox(bounds)
				box = box ? box.unionSelf(childBox) : childBox
			}
		}

		return box
	}
}
