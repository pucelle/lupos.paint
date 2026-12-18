import type {PaintElement, PaintRenderer, PaintScene} from '../../core'
import {PaintViewport} from '../viewport'
import {createSVG, setAttribute} from './helpers/attributes'
import {exportSVG, SVGExportOptions} from './svg-export'
import {SVGResources} from './svg-resources'
import {SVGTree} from './svg-tree'


/** Retained SVG target. Application-owned content in the host is left intact. */
export class SVGRenderer implements PaintRenderer {

	/** Supplied or automatically created SVG host. */
	readonly el: SVGSVGElement

	/** View changes request a presentation only on this target. */
	readonly viewport = new PaintViewport(() => this.scene?.invalidateRenderer(this))

	/** The scene owning the current native handles. */
	private scene: PaintScene | null = null

	/** Renderer-owned definition container. */
	private defs: SVGDefsElement

	/** Scene-to-view transform lives above the root group. */
	private layer: SVGGElement

	/** Definitions shared by the main tree and its resource subtrees. */
	private resources: SVGResources

	/** Native handles for the main scene. */
	private tree: SVGTree

	/** Replay from live elements after an interrupted DOM update. */
	private failed = false

	constructor(el?: SVGSVGElement) {
		this.el = el ?? document.createElementNS('http://www.w3.org/2000/svg', 'svg')
		this.defs = createSVG(this.el, 'defs')
		this.layer = createSVG(this.el, 'g')
		this.resources = new SVGResources(this.defs)
		this.tree = new SVGTree(this.layer, this.resources)
	}

	/** Reject accidental sharing before the second scene schedules a frame. */
	attach(scene: PaintScene) {
		if (this.scene && this.scene !== scene) {
			throw new Error('This SVG renderer is already attached to another scene.')
		}

		this.scene = scene
	}

	/** Find a native element currently retained by this view. */
	getElement(node: PaintElement) {
		return this.tree.getElement(node)
	}

	/** Apply a scene presentation and any coalesced viewport changes. */
	render(scene: PaintScene) {
		this.attach(scene)
		let replay = this.failed
		if (replay) {
			this.reset()
		}

		this.failed = true
		if (!this.layer.parentNode) {
			this.el.append(this.defs, this.layer)
		}

		let view = this.viewport.transform
		setAttribute(this.layer, 'transform', view.isI() ? null : view.toString())
		this.resources.setView(view)
		this.tree.render(scene, view, this.viewport.visibleBox, replay)
		this.resources.flush()
		this.failed = false
	}

	/** Release only renderer-owned content, keeping the viewport for reuse. */
	clear() {
		this.reset()
		this.layer.remove()
		this.defs.remove()
		this.scene = null
		this.failed = false
	}

	/** Discard incomplete or detached native state. */
	private reset() {
		this.tree.clear()
		this.resources.clear()
	}

	/** Render an independent SVG, including any graphics culled from the live view. */
	async exportSVG(options: SVGExportOptions = {}) {
		let scene = this.scene
		if (!scene) {
			throw new Error('SVG export requires an attached scene.')
		}

		await scene.untilRendered()

		if (this.scene !== scene) {
			throw new Error('The renderer was detached during export.')
		}

		return exportSVG(this.el, scene.root, this.viewport, options)
	}

	/** Serialize in the host document's DOM environment. */
	async exportString(options?: SVGExportOptions) {
		let svg = await this.exportSVG(options)
		let Serializer = svg.ownerDocument.defaultView?.XMLSerializer ?? XMLSerializer
		
		return new Serializer().serializeToString(svg)
	}

	/** Produce a downloadable SVG file. */
	async exportBlob(options?: SVGExportOptions) {
		return new Blob([await this.exportString(options)], {type: 'image/svg+xml'})
	}
}
