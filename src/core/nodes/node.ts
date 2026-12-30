import {trackSetOne, UnObserved} from 'lupos'
import * as TreeUtils from './tree-utils'
import {PaintElementFlags} from '../paint-types'
import type {PaintGraphic} from './graphic'
import {forgetPaintRemoval} from '../../transitions/removal'
import type {PaintComponent} from '../component'
import type {PaintScene} from '../scene'
import type {PaintComment} from './comment'
import type {PaintElement} from './element'
import type {PaintGroup} from './group'
import {NotificationKey} from '../notification-keys'


/** Each node reports one exact kind. Element and Comment keep their DOM values. */
export enum PaintNodeType {

	/** A graphic or other non-container element. */
	Element = 1,

	/** A container without a component lifecycle. */
	Group = 2,

	/** A group with a reactive component lifecycle. */
	Component = 4,

	/** A template anchor. */
	Comment = 8,
}


/** Both plain groups and components can contain children. */
const GROUP_TYPES = PaintNodeType.Group | PaintNodeType.Component

/** All kinds that participate in layout and rendering. */
const ELEMENT_TYPES = PaintNodeType.Element | GROUP_TYPES

/** Leaves share an empty child list. */
const EMPTY_NODES: readonly PaintNode[] = Object.freeze([])

/** Leave room for repeated insertions between adjacent siblings. */
const SIBLING_ORDER_STEP = 2 ** 20

/** A redistributed gap can accept at least ten more successive halvings. */
const MIN_SIBLING_ORDER_STEP = 2 ** 10


/** A retained scene node. Detached subtrees keep their identity and relative order. */
export abstract class PaintNode implements UnObserved {

	/** Compare preorder within a tree. Separate trees have no relative order and return zero. */
	static compareTreeOrder(a: PaintNode, b: PaintNode): number {
		let left = a.parentNode
		let right = b.parentNode

		if (left === right) {
			return left ? a.siblingOrder - b.siblingOrder : 0
		}

		if (left === b) {
			return 1
		}

		if (right === a) {
			return -1
		}

		// A component and its primitive often appear together in the same layout pass.
		if (left && right) {
			if (left.parentNode === right) {
				return left.siblingOrder - b.siblingOrder
			}

			if (right.parentNode === left) {
				return a.siblingOrder - right.siblingOrder
			}
			
			if (left.parentNode && left.parentNode === right.parentNode) {
				return left.siblingOrder - right.siblingOrder
			}
		}

		return PaintNode.compareBranches(a, b)
	}

	/** Align depths and compare the first distinct branches below their common ancestor. */
	private static compareBranches(a: PaintNode, b: PaintNode): number {
		let difference = TreeUtils.getDepth(a) - TreeUtils.getDepth(b)

		for (let i = 0; i < difference; i++) {
			a = a.parentNode!
		}
		for (let i = 0; i > difference; i--) {
			b = b.parentNode!
		}

		if (a === b) {
			return difference
		}

		while (a.parentNode !== b.parentNode) {
			a = a.parentNode!
			b = b.parentNode!
		}

		return a.parentNode ? a.siblingOrder - b.siblingOrder : 0
	}

	/** Sort in place by structural order, grouping separate roots by first appearance. */
	static sortTreeOrder<T extends PaintNode>(nodes: T[]): T[] {
		return TreeUtils.sortTreeOrder(nodes, PaintNode.compareTreeOrder)
	}

	/**
	 * Return unique nodes at exactly the requested depth in tree order.
	 * Depth counts parent links from the scene root or detached subtree root (depth 0).
	 * Direct children have depth 1, grandchildren depth 2, even if their ancestors are omitted.
	 */
	static filterByDepth<T extends PaintNode>(nodes: readonly T[], depth: number): T[] {
		return TreeUtils.filterByDepth(nodes, depth, PaintNode.compareTreeOrder)
	}


	/** Exact kind of this node. */
	abstract get nodeType(): PaintNodeType

	/** Sparse position used for binary lookup among direct siblings. */
	private siblingOrder!: number

	/**
	 * Whether the node is detaching.
	 * Repeated removal requests during a detach callback are ignored.
	 */
	private detaching!: boolean

	/** Direct parent in the scene tree. */
	private parentNode!: PaintGroup | null

	/** Current mount, independent of whether this node has a parent. */
	private mount!: PaintScene | null

	constructor() {
		this.initNode()
	}

	/** Initialize the same structural state for comments and elements. */
	protected initNode() {
		this.siblingOrder = 0
		this.detaching = false
		this.parentNode = null
		this.mount = null
	}

	/** Whether this node participates in layout and painting. */
	isElement(): this is PaintElement {
		return (this.nodeType & ELEMENT_TYPES) !== 0
	}

	/** Structural nodes have no drawing categories. */
	get elementFlags(): PaintElementFlags {
		return PaintElementFlags.None
	}

	/** Whether this is a PaintGraphic instance or a subclass. */
	isGraphic(): this is PaintGraphic {
		return (this.elementFlags & PaintElementFlags.Graphic) !== 0
	}

	/** Whether this node is a plain group or a component. */
	isGroup(): this is PaintGroup {
		return (this.nodeType & GROUP_TYPES) !== 0
	}

	/** Whether this node has a reactive component lifecycle. */
	isComponent(): this is PaintComponent {
		return this.nodeType === PaintNodeType.Component
	}

	/** Whether this node is a structural anchor. */
	isComment(): this is PaintComment {
		return this.nodeType === PaintNodeType.Comment
	}

	/** @internal Read-only position within this parent. Positions can overlap across parents. */
	get $siblingOrder(): number {
		return this.siblingOrder
	}

	/** All direct nodes in structural order, including comments. */
	get childNodes(): readonly PaintNode[] {
		return EMPTY_NODES
	}

	/** Direct parent, or null for a root or detached node. */
	get parent(): PaintGroup | null {
		return this.parentNode
	}

	/** Include this node itself when testing membership. */
	contains(node: PaintNode | null): boolean {
		return TreeUtils.contains(this, node)
	}

	/** Only strict ancestors qualify. */
	isDescendantOf(node: PaintNode): boolean {
		return TreeUtils.contains(node, this.parent)
	}

	/** Find the nearest matching instance, starting at this node. */
	closest<T extends PaintNode>(type: abstract new (...args: any[]) => T): T | null {
		for (let node: PaintNode | null = this; node; node = node.parent) {
			if (node instanceof type || type.prototype === PaintNode.prototype) {
				return node as T
			}
		}

		return null
	}

	/** Scene currently responsible for scheduling this node. */
	get scene(): PaintScene | null {
		return this.mount
	}

	/** Whether the node belongs to a live scene. */
	get attached(): boolean {
		return this.scene !== null
	}

	/**
	 * Whether detach callbacks are running for this subtree.
	 * @internal
	 */
	get $detaching(): boolean {
		return this.detaching
	}

	/** Immediately preceding node, including a template marker. */
	get previousSibling(): PaintNode | null {
		let parent = this.parent
		return parent?.childNodes[parent.$childIndex(this) - 1] ?? null
	}

	/** Immediately following node, including a template marker. */
	get nextSibling(): PaintNode | null {
		let parent = this.parentNode
		return parent?.childNodes[parent.$childIndex(this) + 1] ?? null
	}

	/** Insert siblings at this node's position. */
	before(...nodes: PaintNode[]) {
		this.parentNode?.$insertNodes(nodes, this)
	}

	/** Insert siblings after this node. */
	after(...nodes: PaintNode[]) {
		this.parentNode?.$insertNodes(nodes, this.nextSibling)
	}

	/** Replaces the node, keeping it attached if it also appears in the replacement. */
	replaceWith(...nodes: PaintNode[]) {
		if (this.parentNode) {
			this.before(...nodes)
			if (!nodes.includes(this)) {
				this.remove()
			}
		}
	}

	/** Remove this node from its parent, if attached. */
	remove() {
		this.parentNode?.removeChild(this)
	}

	/** @internal Update the parent link once the group has edited its child list. */
	$setParent(parent: PaintGroup | null, index = 0) {
		let changed = this.parentNode !== parent

		this.parentNode = parent

		if (parent) {
			this.assignSiblingOrder(parent.childNodes, index)
		}

		if (changed) {
			trackSetOne(this, NotificationKey.Parent)
		}
	}

	/**
	 * Reorders a contiguous group of siblings while preserving the range's sparse positions.
	 * @internal
	 */
	static $reorderSiblings(siblings: PaintNode[], start: number, next: readonly PaintNode[]) {
		let orders = new Array<number>(next.length)

		for (let i = 0; i < next.length; i++) {
			orders[i] = siblings[start + i].siblingOrder
		}

		for (let i = 0; i < next.length; i++) {
			let node = next[i]
			node.siblingOrder = orders[i]
			siblings[start + i] = node
		}
	}

	/** Keep valid positions and redistribute only when the gap is full. */
	private assignSiblingOrder(siblings: readonly PaintNode[], index: number) {
		let left = siblings[index - 1]?.siblingOrder ?? -Infinity
		let right = siblings[index + 1]?.siblingOrder ?? Infinity

		if (left < this.siblingOrder && this.siblingOrder < right) {
			return
		}

		if (left === -Infinity) {
			this.siblingOrder = right - SIBLING_ORDER_STEP
		}
		else if (right === Infinity) {
			this.siblingOrder = left + SIBLING_ORDER_STEP
		}
		else if (right - left > 1) {
			this.siblingOrder = Math.floor((left + right) / 2)
		}
		else {
			this.spreadSiblingOrders(siblings, index)
		}
	}

	/** Widen the crowded range until its existing neighbors leave enough space. */
	private spreadSiblingOrders(siblings: readonly PaintNode[], index: number) {
		for (let radius = 1; ; radius *= 2) {
			let start = Math.max(0, index - radius)
			let end = Math.min(siblings.length, index + radius + 1)
			let gaps = end - start + 1
			let left = siblings[start - 1]?.siblingOrder
			let right = siblings[end]?.siblingOrder
			let step = SIBLING_ORDER_STEP

			// At either end the range can grow freely. Interior ranges use the entire gap.
			if (left === undefined) {
				left = right === undefined ? -step : right - step * gaps
			}
			else if (right !== undefined) {
				step = Math.floor((right - left) / gaps)
				if (step < MIN_SIBLING_ORDER_STEP) {
					continue
				}
			}

			for (let i = start; i < end; i++) {
				siblings[i].siblingOrder = left + step * (i - start + 1)
			}

			return
		}
	}

	/**
	 * Attaches the node to a scene before attaching its children.
	 * @internal
	 */
	$attach(this: PaintNode, scene: PaintScene) {
		if (this.mount) {
			return
		}

		this.mount = scene
		trackSetOne(this, NotificationKey.Scene)

		this.onAttach()
		this.attachChildren(scene)
	}

	/**
	 * Detaches the subtree while its previous parent is still available.
	 * @internal
	 */
	$detach(this: PaintNode) {
		if (!this.mount) {
			return
		}

		forgetPaintRemoval(this)
		this.detaching = true

		try {
			this.onDetach()
			this.mount = null
			trackSetOne(this, NotificationKey.Scene)

			this.detachChildren()
		}
		finally {
			this.detaching = false
		}
	}

	/** Called once when the node attaches to a scene, before its children attach. */
	protected onAttach() {}

	/** Attaches the node's children to the scene. Only groups have children. */
	protected attachChildren(_scene: PaintScene) {}

	/** Called before the node leaves its scene. Use this hook to release scene resources. */
	protected onDetach() {}

	/** Detaches the children after their parent leaves the scene. */
	protected detachChildren() {}
}
