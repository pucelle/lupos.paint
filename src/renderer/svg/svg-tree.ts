import {eligible} from '../interaction/dispatch'
import {createSVG, setAttribute, type SVGGeometryAttributes} from './helpers/attributes'
import {Box, Matrix} from 'ff-kit'
import {EditType, getEditRecord} from 'lupos'
import {PaintDirty, PaintElement, PaintGroup, PaintScene} from '../../core'
import {INHERITED} from '../../core/dirty'
import type {Path} from '../../elements'
import {getGraphicBounds, getInteractionBounds, ViewportCuller} from '../helpers'
import {createElement, updateElement} from './elements/element'
import type {SVGResources} from './svg-resources'


/** Keep native identities for a main view or an isolated mask or pattern. */
export class SVGTree {

	/** The viewport or definition enclosing this tree. */
	private host: SVGElement

	/** The local properties last applied to each SVG element in this view. */
	private elements = new Map<PaintElement, SVGGeometryAttributes & {el: SVGElement, revision: number, singular: boolean}>()

	/**
	 * The scene bounds of all graphics, including culled ones,
	 * so panning only requires new intersection tests.
	 */
	private boxes = new WeakMap<PaintElement, Box | null>()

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

	/** Reverse lookup includes text spans, image layers and native hit rectangles. */
	private owners = new WeakMap<Element, PaintElement>()

	/** Transparent local bounds beneath ordinary group children. */
	private areas = new Map<PaintGroup, SVGElement>()

	/** Descendants may explicitly override inherited SVG pointer-events. */
	private blocked = new WeakSet<PaintGroup>()

	/** Walk only native descendants of the managed drawing layer. */
	resolve(target: EventTarget | null): PaintElement | null {
		let el = target as Element | null

		while (el && el !== this.host) {
			let owner = this.owners.get(el)
			if (owner) {
				return owner
			}
			el = el.parentElement
		}

		return null
	}

	/** Match native picking to logical eligibility without querying shape geometry. */
	private updateInput(node: PaintElement, el: SVGElement) {
		let enabled = eligible(node, true)
		let mode = node.hitTestMode
		let value: string | null = null
		if (node.isGroup()) {
			let area = this.areas.get(node)
			let box = node.layoutBox

			if (enabled && mode === 'bounds' && box) {
				if (!area) {
					area = createSVG(el, 'rect')
					this.areas.set(node, area)
					setAttribute(area, 'fill', 'transparent')
					setAttribute(area, 'pointer-events', 'all')
					el.insertBefore(area, el.firstChild)
				}
				
				for (let key of ['x', 'y', 'width', 'height'] as const) {
					setAttribute(area, key, box[key])
				}
			}
			else if (area) {
				area.remove()
				this.areas.delete(node)
			}

			if (this.blocked.has(node) === enabled) {
				if (enabled) {
					this.blocked.delete(node)
				}
				else {
					this.blocked.add(node)
				}
				for (let child of node.children) {
					let native = this.getElement(child)
					if (native) {
						this.updateInput(child, native)
					}
				}
			}
		}
		else if (mode === 'bounds') {
			value = 'bounding-box'
		}
		else if (mode !== 'auto') {
			if (!node.isShape()) {
				value = 'none'
			}
			else {
				value = mode === 'stroke' && node.isTapered() ? 'fill' : mode
			}
		}
		else if (node.isShape()) {
			let tapered = node.isTapered()
			let fill = tapered ? node.strokeOpacity : node.fillOpacity

			if (fill <= 0 || node.strokeOpacity <= 0) {
				let inside = fill > 0 && node.fill && node.fill !== 'none'
				let edge = !tapered && node.strokeOpacity > 0 && node.stroke && node.stroke !== 'none'
				value = inside ? 'visibleFill' : edge ? 'visibleStroke' : 'none'
			}
		}

		setAttribute(el, 'pointer-events', enabled ? value : 'none')
	}

	/** Query an existing native handle without creating one. */
	getElement(node: PaintElement): SVGElement | null {
		return this.elements.get(node)?.el ?? null
	}

	/** Apply removals by identity even if the element now belongs to another scene. */
	render(scene: PaintScene, view: Readonly<Matrix>, bounds: Box | null, replay = false) {
		for (let node of scene.removedNodes) {
			this.remove(node)
		}

		let scaled = !Matrix.sameLinearPart(this.view, view)
		this.view = view

		let changes = scene.dirtyNodes
		let retest = this.culler.update(bounds) && this.elements.has(scene.root)
		
		if (retest && !bounds) {
			this.boxes = new WeakMap()
		}

		if (replay || retest || scaled && this.tapered.size) {
			let expanded = new Map(changes)

			if (replay || retest) {
				for (let node of scene.walkElements()) {
					if (replay) {
						expanded.set(node, PaintDirty.All)
					}
					else if (node.isGraphic() && !expanded.has(node)) {

						// Keep the culling margin current even for unchanged graphics.
						let box = this.boxes.get(node)
						if (box === undefined || this.culler.includes(box) !== this.elements.has(node)) {
							expanded.set(node, PaintDirty.None)
						}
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
			let el = this.getElement(node)
			if (el) {
				updateElement(el, node, PaintDirty.RenderGeometry, this.resources, view)
			}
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
			if (flags & PaintDirty.Geometry && node.isPath()) {
				
				// Entering or leaving tapered mode exchanges the fill and stroke roles.
				let tapered = node.isTapered()
				if (tapered !== this.tapered.has(node)) {
					flags |= PaintDirty.Style
				}

				if (tapered) {
					this.tapered.add(node)
				}
				else {
					this.tapered.delete(node)
				}
			}

			if (cull && node.isGraphic()) {
				let box = this.boxes.get(node)

				if (box === undefined || flags & ~(PaintDirty.Opacity | PaintDirty.Visibility)) {
					box = node.hitTestMode === 'stroke' && node.isShape() && node.stroke === null && !node.isTapered()
						? getInteractionBounds(node)
						: getGraphicBounds(node, this.view)

					this.boxes.set(node, box)
				}

				if (!this.culler.includes(box)) {
					this.remove(node, true)
					continue
				}
			}

			let entry = this.elements.get(node)
			if (!entry) {
				let el = createElement(this.host, node, this.simplified)
				entry = {el, revision: -1, singular: false}

				this.elements.set(node, entry)
				this.owners.set(el, node)

				flags = PaintDirty.All

				if (node === root) {
					this.host.appendChild(el)
				}
				else if (node.parent) {
					parents.add(node.parent)
				}
			}

			let el = entry.el
			if (flags & PaintDirty.Structure) {

				// A group can become the child of its former descendant in a single frame.
				if (el.parentNode && node !== root && node.parent && el.parentNode !== this.getElement(node.parent)) {
					el.remove()
					parents.add(node.parent)
				}
				
				if (node.isGroup()) {
					parents.add(node)
				}
			}

			// A translation cannot change native eligibility. Singular ancestors can.
			let inputChanged = false
			if (flags & PaintDirty.Transform) {
				let singular = !node.worldTransform.getDeterminant()
				inputChanged = entry.singular !== singular
				entry.singular = singular
			}

			// An SVG ancestor already applies inherited changes.
			// Tapered paths still depend on scale.
			if (flags & INHERITED && !(flags & PaintDirty.Structure) && entry.revision === node.$localRevision) {
				if (flags & PaintDirty.Transform && node.isPath() && node.isTapered()) {
					flags |= PaintDirty.RenderGeometry
				}
				flags &= ~INHERITED
			}

			if (inputChanged) {
				flags |= PaintDirty.Interaction
			}

			if (flags) {
				updateElement(el, node, flags, this.resources, this.view, this.simplified, entry)
				
				if (flags & (PaintDirty.Structure | PaintDirty.Interaction | PaintDirty.Opacity)
					|| node.isGroup() && node.hitTestMode === 'bounds' && flags & PaintDirty.Layout
					|| node.isShape() && flags & PaintDirty.Style) {
					this.updateInput(node, el)
				}

				if (flags & INHERITED) {
					entry.revision = node.$localRevision
				}
			}
		}

		for (let group of parents) {
			this.syncChildren(group)
		}
	}

	/** Move only unstable siblings. A new parent might already have claimed a moved child. */
	private syncChildren(group: PaintGroup) {
		let parent = this.getElement(group)
		if (!parent) {
			return
		}

		// Read the live collection once and keep the original insertion anchors.
		let children = parent.children
		let item = children.item.bind(children)
		let previous = new Array<Element>(children.length)
		
		for (let i = 0; i < previous.length; i++) {
			previous[i] = item(i)!
		}

		let area = this.areas.get(group)
		let next: Element[] = area ? [area] : []

		for (let child of group.children) {
			let el = this.getElement(child)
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
	private remove(node: PaintElement, culled = false) {
		if (!culled) {
			this.boxes.delete(node)

			if (node.isPath()) {
				this.tapered.delete(node)
			}
		}

		let el = this.getElement(node)
		if (el) {
			el.remove()

			this.elements.delete(node)
			this.owners.delete(el)

			if (node.isGroup()) {
				this.areas.delete(node)
				this.blocked.delete(node)
			}

			this.resources.release(el)
		}
	}

	/** Also release descendants of a native group that has already been removed. */
	clear() {
		for (let node of this.elements.keys()) {
			this.remove(node)
		}

		this.tapered.clear()
		this.boxes = new WeakMap()
		this.culler = new ViewportCuller()
		this.view = Matrix.i()
	}
}
