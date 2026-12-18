import {Box, Matrix} from 'ff-kit'
import {EditType, getEditRecord} from 'lupos'
import {PaintDirty, PaintElement, PaintGroup, PaintScene} from '../../core'
import type {Path} from '../../elements'
import {getGraphicBounds, ViewportCuller} from '../helpers'
import {createElement, updateElement} from './elements/element'
import {isTapered} from '../helpers/shape'
import type {SVGResources} from './svg-resources'


/** Keep native identities for a main view or an isolated mask or pattern. */
export class SVGTree {

	/** The viewport or definition enclosing this tree. */
	private host: SVGElement

	/** Native handles only. The live scene supplies order and drawing properties. */
	private elements = new Map<PaintElement, SVGElement>()

	/** All trees inside a target share definitions. */
	private resources: SVGResources

	/** Keep a small index of the paths whose outlines need resampling on zoom. */
	private tapered = new Set<Path>()

	/** Translation can often leave every leaf on its current side of the boundary. */
	private culler = new ViewportCuller()

	/** Last applied view snapshot. */
	private view: Readonly<Matrix> = Matrix.i()

	/** Overview rendering applies only to the live view, never to masks or exports. */
	simplified = false

	constructor(host: SVGElement, resources: SVGResources) {
		this.host = host
		this.resources = resources
	}

	/** Query an existing native handle without creating one. */
	getElement(node: PaintElement) {
		return this.elements.get(node) ?? null
	}

	/** Apply removals by identity even if the element now belongs to another scene. */
	render(scene: PaintScene, view: Readonly<Matrix>, bounds: Box | null, replay = false) {
		for (let node of scene.removedNodes) {
			this.remove(node)
		}

		let previous = this.view

		let scaled = previous.a !== view.a || previous.b !== view.b
			|| previous.c !== view.c || previous.d !== view.d
			
		this.view = view

		let changes = scene.dirtyNodes
		let retest = this.culler.update(bounds) && this.elements.has(scene.root)

		if (replay || retest || scaled && this.tapered.size) {
			let expanded = new Map(changes)

			if (replay || retest) {
				for (let node of scene.walkElements()) {
					if (replay) {
						expanded.set(node, PaintDirty.All)
					}
					else if (node.isGraphic() && !expanded.has(node)) {
						expanded.set(node, PaintDirty.None)
					}
				}
			}

			if (scaled) {
				for (let node of this.tapered) {
					expanded.set(node, (expanded.get(node) ?? 0) | PaintDirty.Transform)
				}
			}

			changes = expanded
		}

		this.apply(scene.root, changes, !!bounds)
	}

	/** Ordinary definition graphics already inherit zoom from their consumer. */
	resample(view: Readonly<Matrix>) {
		this.view = view

		for (let node of this.tapered) {
			let el = this.elements.get(node)!
			updateElement(el, node, PaintDirty.Transform, this.resources, view)
		}
	}

	/** Resource content and independent exports use an explicit full synchronization. */
	sync(root: PaintElement, view: Readonly<Matrix>) {
		let changes = new Map<PaintElement, PaintDirty>()
		this.view = view

		/** Collect the live elements of this subtree only. */
		function visit(node: PaintElement) {
			changes.set(node, PaintDirty.All)

			if (node.isGroup()) {
				for (let child of node.children) {
					visit(child)
				}
			}
		}

		visit(root)

		for (let node of this.elements.keys()) {
			if (!changes.has(node)) {
				this.remove(node)
			}
		}

		this.apply(root, changes, false)
	}

	/** Create every required element before reconciling parents in arbitrary dirty order. */
	private apply(root: PaintElement, changes: ReadonlyMap<PaintElement, PaintDirty>, cull: boolean) {
		let parents = new Set<PaintGroup>()

		for (let [node, flags] of changes) {
			let el = this.elements.get(node)
			if (cull && node.isGraphic() && !this.culler.includes(getGraphicBounds(node, this.view))) {
				this.remove(node)
				continue
			}

			if (!el) {
				el = createElement(this.host, node, this.simplified)
				this.elements.set(node, el)

				flags = PaintDirty.All

				if (node === root) {
					this.host.appendChild(el)
				}
				else if (node.parent) {
					parents.add(node.parent)
				}
			}

			if (flags & PaintDirty.Structure) {

				// A group can become the child of its former descendant in a single frame.
				if (el.parentNode && node !== root && node.parent && el.parentNode !== this.elements.get(node.parent)) {
					el.remove()
					parents.add(node.parent)
				}
				
				if (node.isGroup()) {
					parents.add(node)
				}
			}

			if (flags & PaintDirty.Geometry && node.isPath()) {
				if (isTapered(node)) {
					this.tapered.add(node)
				}
				else {
					this.tapered.delete(node)
				}
			}

			if (flags) {
				updateElement(el, node, flags, this.resources, this.view, this.simplified)
			}
		}

		for (let group of parents) {
			this.syncChildren(group)
		}
	}

	/** Move only unstable siblings. A new parent might already have claimed a moved child. */
	private syncChildren(group: PaintGroup) {
		let parent = this.elements.get(group)
		if (!parent) {
			return
		}

		let previous = Array.from(parent.children)
		let next: Element[] = []

		for (let child of group.children) {
			let el = this.elements.get(child)
			if (el) {
				next.push(el)
			}
		}

		for (let edit of getEditRecord(previous, next)) {
			if (edit.type === EditType.Delete) {
				let child = previous[edit.fromIndex]
				if (child.parentNode === parent) {
					child.remove()
				}
			}
			else if (edit.type !== EditType.Leave) {
				parent.insertBefore(next[edit.toIndex], previous[edit.insertIndex] ?? null)
			}
		}
	}

	/** Drop local state without reading a disconnected node's current resources. */
	private remove(node: PaintElement) {
		let el = this.elements.get(node)
		if (el) {
			el.remove()

			this.elements.delete(node)
			this.resources.release(el)

			if (node.isPath()) {
				this.tapered.delete(node)
			}
		}
	}

	/** Also release descendants of a native group that has already been removed. */
	clear() {
		for (let node of this.elements.keys()) {
			this.remove(node)
		}

		this.culler = new ViewportCuller()
		this.view = Matrix.i()
	}
}
