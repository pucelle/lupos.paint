import {PaintElementFlags} from '../paint-types'
import type {PaintGraphic} from './graphic'
import {forgetPaintRemoval, isLeaving} from '../../template/removal'
import type {PaintComponent} from '../component'
import type {PaintScene} from '../scene'
import type {PaintComment} from './comment'
import type {PaintElement} from './element'
import type {PaintGroup} from './group'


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
export abstract class PaintNode {

	/** Compare preorder within a tree. Separate trees have no relative order and return zero. */
	static compareTreeOrder(a: PaintNode, b: PaintNode): number {
		if (a === b) {
			return 0
		}

		if (a.parentNode !== b.parentNode) {
			let difference = a.depth() - b.depth()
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
		}

		return a.parentNode ? a.siblingOrder - b.siblingOrder : 0
	}


	/** Exact kind of this node. */
	abstract get nodeType(): PaintNodeType

	/** Sparse position used for binary lookup among direct siblings. */
	private siblingOrder!: number

	/** Ignore repeated removals requested by a disconnect callback. */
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
	get $siblingOrder() {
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

	/** Scene currently responsible for scheduling this node. */
	get scene() {
		return this.mount
	}

	/** Whether the node belongs to a live scene. */
	get connected() {
		return this.mount !== null
	}

	/** @internal Whether disconnect callbacks are running for this subtree. */
	get $disconnecting() {
		return this.detaching
	}

	/** Immediately preceding node, including a template marker. */
	get previousSibling(): PaintNode | null {
		let parent = this.parentNode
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

	/** Replace this node, preserving its connection if it is part of the replacement. */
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
		this.parentNode = parent
		if (parent) {
			this.assignSiblingOrder(parent.childNodes, index)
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

	/** Compute depth only for comparisons across parents, so moves never rewrite descendants. */
	private depth() {
		let depth = 0
		for (let parent = this.parentNode; parent; parent = parent.parentNode) {
			depth++
		}

		return depth
	}

	/** @internal Attach parent before children so inputs are available during connection. */
	$connect(scene: PaintScene, direct = true) {
		if (this.mount) {
			return
		}

		this.mount = scene
		this.onAttach(direct)

		if (this.mount !== scene) {
			return
		}

		for (let child of this.childNodes) {
			child.$connect(scene, false)
		}
	}

	/** @internal Disconnect the subtree while its former parent is still available. */
	$disconnect(this: PaintNode) {
		if (!this.mount) {
			return
		}

		forgetPaintRemoval(this)
		this.detaching = true
		
		try {
			this.onDetach()
			this.mount = null

			for (let child of [...this.childNodes]) {
				if (child.parentNode !== this) {
					continue
				}

				// Departing children are no longer owned by an active template range.
				if (isLeaving(child)) {
					child.remove()
				}
				else {
					child.$disconnect()
				}
			}
		}
		finally {
			this.detaching = false
		}
	}

	/** Called once per connection. */
	protected onAttach(_direct: boolean) {}

	/** Release resources owned by this connection. */
	protected onDetach() {}
}
