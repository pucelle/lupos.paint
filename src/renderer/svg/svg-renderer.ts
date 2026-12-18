import {Coord, Matrix} from 'ff-kit'
import type {PaintElement, PaintScene} from '../../core'
import {ViewDirty} from '../view-dirty'
import {PaintViewRenderer, PaintViewRendererOptions} from '../view-renderer'
import {createSVG, setAttribute} from './helpers/attributes'
import {exportSVG, rasterizeSVG, SVGCanvasOptions, SVGExportOptions} from './svg-export'
import {SVGResources} from './svg-resources'
import {SVGTree} from './svg-tree'


/** Retained SVG target. Application-owned content in the host is left intact. */
export class SVGRenderer extends PaintViewRenderer<SVGSVGElement> {

	/** Renderer-owned definition container. */
	private defs: SVGDefsElement

	/** Optional backdrop in view coordinates, outside the transformed layer. */
	private backgroundRect: SVGRectElement

	/** Scene-to-view transform lives above the root group. */
	private layer: SVGGElement

	/** Definitions shared by the main tree and its resource subtrees. */
	private resources: SVGResources

	/** Native handles for the main scene. */
	private tree: SVGTree

	constructor(el?: SVGSVGElement, options?: PaintViewRendererOptions) {
		super(el ?? document.createElementNS('http://www.w3.org/2000/svg', 'svg'), options)

		this.defs = createSVG(this.el, 'defs')
		this.backgroundRect = createSVG(this.el, 'rect')
		this.layer = createSVG(this.el, 'g')
		this.resources = new SVGResources(this.defs)
		this.tree = new SVGTree(this.layer, this.resources)
	}

	/** Preserve the host viewBox, CSS transforms and aspect ratio. */
	clientToView(point: Coord) {
		let matrix = this.el.getScreenCTM?.()
		if (!matrix || matrix.a * matrix.d === matrix.b * matrix.c) {
			return null
		}

		return Matrix.fromMatrixLike(matrix).inverse().transformPoint(point)
	}

	/** Map a user-space point through the outer SVG only. */
	viewToClient(point: Coord) {
		let matrix = this.el.getScreenCTM?.()
		return matrix ? Matrix.fromMatrixLike(matrix).transformPoint(point) : null
	}

	/** Native picking requires a displayed SVG in the document. */
	hitTest(point: Coord) {
		let target = this.$targetAt(point)
		return target === this.scene?.root ? null : target
	}

	/** @internal Resolve a stationary pointer or manual query in the owning document. */
	override $targetAt(point: Coord): PaintElement | null {
		let client = this.$readyForInput && this.viewToClient(point)
		if (client && this.el.isConnected) {
			for (let el of this.el.ownerDocument.elementsFromPoint(client.x, client.y)) {
				if (el === this.el || this.el.contains(el)) {
					return this.$resolveEventTarget(el)
				}
			}
		}
		
		return null
	}

	/** @internal The browser already picked the topmost native element. */
	override $resolveEventTarget(target: EventTarget | null) {
		if (target === this.el || target === this.backgroundRect) {
			return this.scene?.root ?? null
		}

		return this.tree.resolve(target)
	}

	/** Find a native element currently retained by this view. */
	getElement(node: PaintElement) {
		return this.tree.getElement(node)
	}

	/** Apply only the changes local to this view and the current scene batch. */
	protected draw(scene: PaintScene, changes: ViewDirty) {
		let replay = !!(changes & ViewDirty.Redraw) && !!this.layer.parentNode
		if (replay) {
			this.reset()
		}

		if (!this.layer.parentNode) {
			this.el.append(this.defs, this.layer)
		}

		if (changes & ViewDirty.Size && this.managedSize) {
			setAttribute(this.el, 'width', this.width)
			setAttribute(this.el, 'height', this.height)
		}

		if (changes & (ViewDirty.Background | ViewDirty.Size | ViewDirty.Redraw)) {
			this.updateBackground()
		}

		let view = this.viewport.transform
		setAttribute(this.layer, 'transform', view.isI() ? null : view.toString())
		
		this.resources.setView(view)
		this.tree.simplified = this.simplifyDetails
		this.tree.render(scene, view, this.culling ? this.viewport.visibleBox : null, replay)
		this.resources.flush()
	}

	/** Respect an application-provided viewBox without changing its origin. */
	private updateBackground() {
		let rect = this.backgroundRect
		if (this.background === null) {
			rect.remove()
			return
		}

		let box = this.el.viewBox?.baseVal
		let hasBox = box && box.width > 0 && box.height > 0
		setAttribute(rect, 'x', hasBox ? box.x : 0)
		setAttribute(rect, 'y', hasBox ? box.y : 0)
		setAttribute(rect, 'width', hasBox ? box.width : '100%')
		setAttribute(rect, 'height', hasBox ? box.height : '100%')
		setAttribute(rect, 'fill', this.background)
		setAttribute(rect, 'pointer-events', 'none')

		if (!rect.parentNode) {
			this.el.insertBefore(rect, this.layer)
		}
	}

	/** Release only renderer-owned native content. */
	protected reset() {
		this.tree.clear()
		this.resources.clear()
		this.layer.remove()
		this.backgroundRect.remove()
		this.defs.remove()
	}

	/** Render a full-detail snapshot, including any graphics culled from the live view. */
	async exportSVG(options: SVGExportOptions = {}) {
		let root = await this.prepareExport(options)
		let background = options.background === undefined ? this.background : options.background

		return exportSVG(this.el, root, this.viewport, {...options, background})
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

	/** Rasterize a self-contained snapshot at the requested pixel density. */
	async exportCanvas(options: SVGCanvasOptions = {}) {
		let svg = await this.exportSVG({...options, embedImages: true, embedFonts: true})
		return rasterizeSVG(svg, options.pixelRatio ?? 1)
	}
}
