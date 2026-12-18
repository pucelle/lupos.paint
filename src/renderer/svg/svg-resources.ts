import {Matrix} from 'ff-kit'
import {getIncrementalId} from 'lupos'
import {PaintElement, PaintResource} from '../../core'
import {ClipPath, Gradient, LinearGradient, Mask, PaintSource, Pattern, RadialGradient} from '../../elements'
import {createSVG, setAttribute} from './helpers/attributes'
import {updateGradient} from './resources/gradient'
import {SVGTree} from './svg-tree'


/** Stable definition identity, even as native attributes change with each revision. */
interface Definition {

	/** Renderer-local definition with a document-unique ID. */
	el: SVGElement

	/** Number of distinct elements referencing the definition. */
	users: number

	/** Last successfully applied revision. */
	version: number

	/** Isolated subtree for masks and patterns. */
	tree?: SVGTree
}


/** Definitions and dependent subtrees belong to one SVG target. */
export class SVGResources {

	/** Generated definitions live separately from the caller's own defs. */
	private defs: SVGDefsElement

	/** Stable handles must survive version changes without rewriting every referencing URL. */
	private entries = new Map<PaintResource, Definition>()

	/** A graphic moving between resource trees can temporarily have two native handles. */
	private references = new Map<SVGElement, Set<PaintResource>>()

	/** Delay deletion until all old and new consumers have been reconciled. */
	private unused = new Set<PaintResource>()

	/** Sampling transform shared by definition contents. */
	private view: Readonly<Matrix> = Matrix.i()

	constructor(defs: SVGDefsElement) {
		this.defs = defs
	}

	/** Resample definition contents on zoom without rebuilding simple gradients. */
	setView(view: Readonly<Matrix>) {
		let old = this.view
		this.view = view

		if (old.a !== view.a || old.b !== view.b || old.c !== view.c || old.d !== view.d) {
			for (let entry of this.entries.values()) {
				entry.tree?.resample(view)
			}
		}
	}

	/** Fill and stroke using the same resource on a node count as one consumer. */
	update(el: SVGElement, node: PaintElement) {
		let previous = this.references.get(el)

		if (!node.$resources?.size) {
			if (previous) {
				this.release(el)
			}
			return
		}

		let next = new Set(node.$resources.values())
		for (let resource of next) {
			this.ensure(resource)
		}

		if (previous) {
			for (let resource of previous) {
				if (!next.has(resource)) {
					this.drop(resource)
				}
			}
		}

		for (let resource of next) {
			if (!previous?.has(resource)) {
				this.entries.get(resource)!.users++
				this.unused.delete(resource)
			}
		}

		this.references.set(el, next)
	}

	/** Resolve local solid colors or a definition previously synchronized by update. */
	resolvePaint(source: PaintSource) {
		return typeof source === 'string' ? source : this.reference(source) ?? 'none'
	}

	/** Return null when a clip or mask reference should be removed. */
	reference(resource: PaintResource | null) {
		return resource ? `url(#${this.entries.get(resource)!.el.id})` : null
	}

	/** Create a native definition once and refresh it on the first use of each version. */
	private ensure(resource: PaintResource) {
		let entry = this.entries.get(resource)
		if (!entry) {
			let el = this.create(resource)

			do {
				el.id = `paint-${getIncrementalId()}`
			} while (this.defs.ownerDocument.getElementById(el.id))

			this.defs.appendChild(el)

			entry = {el, users: 0, version: -1}
			this.entries.set(resource, entry)
			this.unused.add(resource)
		}

		if (entry.version === resource.version) {
			return
		}

		let el = entry.el
		if (resource instanceof Gradient) {
			updateGradient(el, resource)
		}
		else if (resource instanceof ClipPath) {
			let path = el.firstElementChild ?? el.appendChild(createSVG(el, 'path'))
			setAttribute(el, 'clipPathUnits', 'userSpaceOnUse')
			setAttribute(path, 'd', resource.path?.toSVGPathD() ?? '')
			setAttribute(path, 'clip-rule', resource.fillRule)
		}
		else if (resource instanceof Mask || resource instanceof Pattern) {
			if (resource instanceof Mask) {
				setAttribute(el, 'maskContentUnits', 'userSpaceOnUse')
				setAttribute(el, 'mask-type', resource.mode)
			}
			else {
				setAttribute(el, 'patternUnits', 'userSpaceOnUse')
				for (let key of ['x', 'y', 'width', 'height'] as const) {
					setAttribute(el, key, resource[key])
				}
			}

			entry.tree ??= new SVGTree(el, this)
			entry.tree.sync(resource.content, this.view)
		}

		entry.version = resource.version
	}

	/** Only paint resources with a native representation may enter defs. */
	private create(resource: PaintResource) {
		if (resource instanceof LinearGradient) {
			return createSVG(this.defs, 'linearGradient')
		}
		else if (resource instanceof RadialGradient) {
			return createSVG(this.defs, 'radialGradient')
		}
		else if (resource instanceof ClipPath) {
			return createSVG(this.defs, 'clipPath')
		}
		else if (resource instanceof Mask) {
			return createSVG(this.defs, 'mask')
		}
		else if (resource instanceof Pattern) {
			return createSVG(this.defs, 'pattern')
		}

		throw new TypeError(`Unsupported SVG resource: ${resource.constructor.name}`)
	}

	/** Release old resources on removal, replacement or culling. */
	release(el: SVGElement) {
		let previous = this.references.get(el)
		if (previous) {
			for (let resource of previous) {
				this.drop(resource)
			}

			this.references.delete(el)
		}
	}

	/** Keep zero-use definitions alive until all new consumers are known. */
	private drop(resource: PaintResource) {
		if (--this.entries.get(resource)!.users === 0) {
			this.unused.add(resource)
		}
	}

	/** Releasing a content tree can make nested definitions collectible in this same pass. */
	flush() {
		for (let resource of this.unused) {
			let entry = this.entries.get(resource)!
			entry.tree?.clear()
			entry.el.remove()
			this.entries.delete(resource)
		}
		
		this.unused.clear()
	}

	/** Release this target's handles without altering shared paint resources. */
	clear() {
		this.defs.replaceChildren()
		this.references.clear()
		this.entries.clear()
		this.unused.clear()
	}
}
