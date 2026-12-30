import {Matrix, Point} from 'ff-kit'
import type {PaintElement, PaintGroup, PaintScene} from '../../../core'
import type {Shape} from '../../../elements'
import {CHILD_BLOCK_SIZE} from '../../../core/nodes/child-blocks'
import {FitBounds, type BoundsBlocks} from '../../helpers/fit-bounds'
import {ViewportCuller} from '../../helpers/in-out-view'
import {isTapered} from '../../helpers/shape'
import {acceptsInput} from '../../interaction/dispatch'
import type {CanvasPainter} from '../canvas-painter'
import type {CanvasRenderer} from '../canvas-renderer'
import type {CanvasResources} from '../canvas-resources'
import {applyStroke} from '../elements/shape'
import {HitGrid} from './hit-grid'


/** The number of expensive scans needed before building a hit grid. */
const GRID_SCAN_THRESHOLD = 4


/** Lazily allocated per canvas. Reuse the painter's paths and clip resources. */
export class CanvasHitTester {

	/** Include explicit hit regions without changing visual damage or fitting. */
	private bounds: FitBounds

	/**
	 * The scan count or grid for each block list.
	 * A value of `null` keeps the group on block traversal.
	 */
	private grids = new WeakMap<BoundsBlocks, number | HitGrid | null>()

	/** Same scale used to sample revealed and tapered paths during painting. */
	private view = Matrix.i()

	/** Cull against the same scene-space viewport as the painter. */
	private culler = new ViewportCuller()

	/** Use a separate identity context to avoid modifying the visible surface. */
	private context: CanvasRenderingContext2D

	/** Native geometry cache updated by the painter. */
	private resources: CanvasResources

	constructor(renderer: CanvasRenderer, painter: CanvasPainter) {
		this.context = renderer.el.ownerDocument.createElement('canvas').getContext('2d')!
		this.resources = painter.resources
		this.bounds = new FitBounds(painter.damage)

		this.bounds.onBlockChange = (blocks, start, end) => {
			let grid = this.grids.get(blocks)
			if (grid instanceof HitGrid && !grid.update(start, end)) {
				this.grids.set(blocks, null)
			}
		}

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

		let clip = node.clipPath
		let local: Point | undefined

		if (clip || !node.isGroup() || node.hitTestMode === 'bounds') {
			let world = node.worldTransform

			local = world.isI()
				? point
				: world.inverse().transformPoint(point)
		}

		if (clip && local && !this.context.isPointInPath(this.resources.clip(clip), local.x, local.y, clip.fillRule)) {
			return null
		}

		if (node.isGroup()) {
			let target = this.hitChildren(node, point, simplified)
			if (target) {
				return target
			}
		}

		return local && this.inside(node, local, simplified) ? node : null
	}

	/**
	 * Tests children in reverse paint order
	 * using the same shape checks for block and grid candidates.
	 */
	private hitChildren(group: PaintGroup, point: Point, simplified: boolean): PaintElement | null {
		let children = group.children
		let blocks = this.bounds.getBlocks(group)
		let state = blocks && this.grids.get(blocks)

		if (state instanceof HitGrid) {
			let indices = state.at(point)
			if (indices) {
				for (let i = indices.length - 1; i >= 0; i--) {
					let target = this.hit(children[indices[i]], point, simplified)
					if (target) {
						return target
					}
				}
			}
			return null
		}

		let target: PaintElement | null = null
		let visited = 0
		let end = children.length

		while (end > 0 && !target) {
			let block = blocks ? Math.floor((end - 1) / CHILD_BLOCK_SIZE) : 0
			let start = block * CHILD_BLOCK_SIZE

			if (!blocks || blocks[block]?.containsPoint(point)) {
				let i = end

				while (i > start && !target) {
					target = this.hit(children[--i], point, simplified)
				}

				visited += end - i
			}

			end = start
		}

		// Count scans that visit at least a quarter of the group toward the indexing threshold.
		if (blocks && state !== null && visited * 4 >= children.length) {
			let scans = (state ?? 0) + 1
			if (scans < GRID_SCAN_THRESHOLD) {
				this.grids.set(blocks, scans)
			}
			else {
				let grid = new HitGrid(children, this.bounds)
				this.grids.set(blocks, grid.update(0, children.length) ? grid : null)
			}
		}

		return target
	}

	/** Resolve detailed text and image placements in local coordinates. */
	private inside(node: PaintElement, point: Point, simplified: boolean): boolean | undefined {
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
	private shape(shape: Shape, point: Point): boolean {
		let mode = shape.hitTestMode
		let stroke = mode === 'stroke'
			|| mode === 'auto' && shape.stroke && shape.stroke !== 'none' && shape.strokeOpacity > 0
		let tapered = isTapered(shape)
		let fill = mode === 'fill' || (tapered ? stroke
			: mode === 'auto' && shape.fill && shape.fill !== 'none' && shape.fillOpacity > 0)

		let inside = fill ? primitiveFill(shape, point) : false
		if (inside || inside === false && !stroke) {
			return inside
		}

		let entry = this.resources.pathEntry(shape, this.view)
		if (!entry) {
			return false
		}

		let {path} = entry
		if (inside === undefined && this.context.isPointInPath(path, point.x, point.y, shape.fillRule)) {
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


/**
 * Returns whether the point lies in a primitive fill,
 * or `undefined` when Canvas must test the path.
 */
function primitiveFill(shape: Shape, point: Point): boolean | undefined {
	if (shape.isCircle()) {
		let x = point.x - shape.cx
		let y = point.y - shape.cy

		return shape.r > 0 && insideOval(x * x + y * y, shape.r * shape.r)
	}

	if (shape.isEllipse()) {
		if (shape.rx <= 0 || shape.ry <= 0) {
			return false
		}

		let x = point.x - shape.cx
		let y = point.y - shape.cy
		let cos = Math.cos(shape.xAxisAngle)
		let sin = Math.sin(shape.xAxisAngle)
		let u = (cos * x + sin * y) / shape.rx
		let v = (cos * y - sin * x) / shape.ry

		return insideOval(u * u + v * v, 1)
	}

	if (shape.isRect()) {
		let width = shape.actualWidth
		let height = shape.actualHeight
		let x = Math.min(point.x, width - point.x)
		let y = Math.min(point.y, height - point.y)

		if (width <= 0 || height <= 0 || x < 0 || y < 0) {
			return false
		}

		if (!shape.rx && !shape.ry) {
			return true
		}

		let {rx, ry} = shape.cornerRadii
		if (x >= rx || y >= ry) {
			return true
		}

		let u = 1 - x / rx
		let v = 1 - y / ry

		return insideOval(u * u + v * v, 1)
	}

	return undefined
}


/**
 * Returns whether the point lies inside the oval,
 * or `undefined` near the edge where Canvas must resolve the hit.
 */
function insideOval(distanceSquared: number, radiusSquared: number): boolean | undefined {
	if (Math.abs(distanceSquared - radiusSquared) <= radiusSquared * 0.002) {
		return undefined
	}
	
	return distanceSquared < radiusSquared
}
