import {type PaintComponent, type PaintElement, PaintGroup, PaintScene} from '../core'
import {type PaintViewRenderer, SVGRenderer, ViewDirty, type PaintViewPresentation} from '../renderer'


/** The coordinate space used to position an overlay decoration. */
export type OverlayCoordinates = 'scene' | 'view'


/** Represents an independent SVG surface for editing controls above a renderer. */
export class PaintOverlay {

	/** @internal Mounts overlay artwork and starts its component lifecycle. */
	static $mountElement(layer: PaintGroup, element: PaintElement) {
		layer.appendChild(element)
		if (element.isComponent()) {
			layer.scene!.connectComponent(element)
		}
	}

	/** @internal Detaches reusable artwork before removing its temporary layer. */
	static $removePreview(layer: PaintGroup | undefined) {
		if (layer) {
			layer.firstChild?.remove()
			layer.remove()
		}
	}

	/** The SVG renderer that presents the decorations above the main surface. */
	readonly renderer: SVGRenderer

	/** The separate scene that keeps decorations out of document bounds and exports. */
	readonly scene: PaintScene

	/** The layer that follows the main viewport's pan, zoom and rotation. */
	readonly sceneLayer = new PaintGroup()

	/** The layer that uses logical view pixels regardless of zoom. */
	readonly viewLayer = new PaintGroup()

	/** The renderer whose size and viewport the overlay follows. */
	private main: PaintViewRenderer

	/** Creates an overlay that follows the supplied renderer. */
	constructor(renderer: PaintViewRenderer) {
		this.main = renderer

		let el = this.main.el.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg')
		el.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;touch-action:none'
		this.renderer = new SVGRenderer(el, {interactable: true})

		this.scene = new PaintScene(this.renderer)
		this.scene.mount(this.sceneLayer)
		this.scene.mount(this.viewLayer)

		renderer.on('rendered', this.sync, this)

		this.sync()
		this.$mount()
	}

	/** Updates the overlay size and scene transform after the main renderer draws. */
	private sync(frame?: PaintViewPresentation) {
		if (!frame || frame.changes & ViewDirty.Size) {
			this.renderer.resize(this.main.width, this.main.height)
		}

		if (!frame || frame.changes & ViewDirty.Transform) {
			this.sceneLayer.transform = this.main.viewport.transform
		}
	}

	/** @internal Places the overlay above the main surface in its positioned container. */
	$mount() {
		let parent = this.main.el.parentElement
		if (parent) {
			this.renderer.appendTo(parent)
		}
	}

	/** Connects a component to the overlay until it leaves the scene. */
	mount(component: PaintComponent, coordinates: OverlayCoordinates) {
		PaintOverlay.$mountElement(this.getLayer(coordinates), component)
	}

	/** Creates a passive group for a temporary preview. */
	createLayer(coordinates: OverlayCoordinates): PaintGroup {
		let layer = new PaintGroup()
		layer.disabled = true
		this.getLayer(coordinates).appendChild(layer)
		return layer
	}

	/** Returns the layer that follows the camera or stays fixed in view pixels. */
	private getLayer(coordinates: OverlayCoordinates): PaintGroup {
		return coordinates === 'scene' ? this.sceneLayer : this.viewLayer
	}

	/** Releases the overlay and its listeners without detaching the main renderer. */
	dispose() {
		this.main.off('rendered', this.sync, this)
		this.renderer.remove()
		this.scene.dispose()
	}
}
