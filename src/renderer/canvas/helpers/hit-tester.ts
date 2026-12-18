import {Matrix, Point} from 'ff-kit'
import type {PaintElement, PaintScene} from '../../../core'
import type {Shape} from '../../../elements'
import {FitBounds} from '../../helpers/fit-bounds'
import {ViewportCuller} from '../../helpers/in-out-view'
import {isTapered} from '../../helpers/shape'
import {acceptsInput} from '../../interaction/dispatch'
import type {CanvasRenderer} from '../canvas-renderer'
import type {CanvasResources} from '../canvas-resources'
import {applyStroke} from '../elements/shape'


/** Lazily allocated per canvas. Reuse the painter's paths and clip resources. */
export class CanvasHitTester {

	/** Include explicit hit regions without changing visual damage or fitting. */
	private bounds = new FitBounds(true)

	/** Same scale used to sample revealed and tapered paths during painting. */
	private view = Matrix.i()

	/** Cull against the same scene-space viewport as the painter. */
	private culler = new ViewportCuller()

	/** Use a separate identity context to avoid modifying the visible surface. */
	private context: CanvasRenderingContext2D

	/** Native geometry cache updated by the painter. */
	private resources: CanvasResources

	constructor(renderer: CanvasRenderer, resources: CanvasResources) {
		this.context = renderer.el.ownerDocument.createElement('canvas').getContext('2d')!
		this.resources = resources
		this.update(renderer.scene!, renderer)
	}

	/** Refresh only invalidated subtree extents during presentation. */
	update(scene: PaintScene, renderer: CanvasRenderer) {
		this.view = renderer.viewport.transform.scale(renderer.pixelRatio)
		this.culler.update(renderer.culling ? renderer.viewport.visibleBox : null)
		this.bounds.update(scene, this.view)
	}

	/** Visit the frontmost eligible branch first, ignoring comment anchors. */
	hit(node: PaintElement, point: Point, simplified: boolean): PaintElement | null {
		let bounds = this.bounds.get(node)
		if (!bounds?.containsPoint(point) || !acceptsInput(node) || !this.culler.includes(bounds)) {
			return null
		}

		let local = node.worldTransform.inverse().transformPoint(point)
		let clip = node.clipPath
		if (clip && !this.context.isPointInPath(this.resources.clip(clip), local.x, local.y, clip.fillRule)) {
			return null
		}

		if (node.isGroup()) {
			let children = node.children
			for (let i = children.length - 1; i >= 0; i--) {
				let target = this.hit(children[i], point, simplified)
				if (target) {
					return target
				}
			}
		}

		return this.inside(node, local, simplified) ? node : null
	}

	/** Resolve detailed text and image placements in local coordinates. */
	private inside(node: PaintElement, point: Point, simplified: boolean) {
		let mode = node.hitTestMode
		if (mode === 'none') {
			return false
		}
		if (mode === 'bounds' || simplified && mode === 'auto' && (node.isTextBlock() || node.isImage())) {
			return node.layoutBox?.containsPoint(point)
		}
		if (node.isShape()) {
			return this.shape(node, point)
		}
		if (mode !== 'auto') {
			return false
		}

		if (node.isImage()) {
			let box = node.placement?.destination ?? (node.placeholder ? node.localBox : null)
			return box?.containsPoint(point)
		}
		if (node.isTextBlock()) {
			for (let line of node.lines) {
				for (let run of line.runs) {
					if (point.x >= run.x && point.x <= run.x + run.width
						&& point.y >= line.y - run.ascent && point.y <= line.y + run.descent) {
						return true
					}
				}
			}
		}
		return false
	}

	/** Use native winding for fills and tapered outlines, local geometry for regular strokes. */
	private shape(shape: Shape, point: Point) {
		let entry = this.resources.pathEntry(shape, this.view)
		if (!entry) {
			return false
		}

		let {path} = entry
		let mode = shape.hitTestMode
		let stroke = mode === 'stroke'
			|| mode === 'auto' && shape.stroke && shape.stroke !== 'none' && shape.strokeOpacity > 0
		let tapered = isTapered(shape)
		let fill = mode === 'fill' || (tapered ? stroke
			: mode === 'auto' && shape.fill && shape.fill !== 'none' && shape.fillOpacity > 0)

		if (fill && this.context.isPointInPath(path, point.x, point.y, shape.fillRule)) {
			return true
		}
		if (!tapered && stroke && shape.strokeWidth > 0) {

			// Primitives construct their local curves lazily on the first stroke query.
			let geometry = entry.geometry ?? shape.getPath()
			if (geometry?.$supportsStrokeHit(shape)) {
				return geometry.isPointInStroke(point, shape.strokeWidth, shape)
			}

			applyStroke(this.context, shape)
			return this.context.isPointInStroke(path, point.x, point.y)
		}
		return false
	}
}
