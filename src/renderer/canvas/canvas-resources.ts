import {Box, Matrix} from 'ff-kit'
import {PaintDirty, PaintElement, PaintResource, PaintResourceCache, PaintScene} from '../../core'
import {Line} from '../../elements/curves/line'
import type {ClipPath, Mask, PaintSource, Pattern, Shape, ShapePath} from '../../elements'
import {getRenderScale} from '../helpers'
import {ResourceReferences} from '../helpers/resource-references'
import {getShapeRenderPath} from '../helpers/shape'
import {createCanvasPath, primitivePath} from './helpers/path'
import {CanvasSurface} from './helpers/surface'
import {createGradient} from './resources/gradient'
import {applyLuminance} from './resources/mask'


/** Render an isolated resource scene into the consumer's coordinate system. */
type PaintContent = (surface: CanvasSurface, root: PaintElement, view: Matrix) => void


/** Represents a native canvas path cached for a shape. */
interface PathEntry {

	/** The rendered geometry, or `null` for a primitive. */
	geometry: ShapePath

	/** The native path used for drawing. */
	path: Path2D
}


/** Keep a single raster variant per resource and target. */
interface RasterEntry {

	/** Persistent tile or mask pixels. */
	surface: CanvasSurface

	/** Sampling transform used by the last successful rasterization. */
	view?: Matrix

	/** Native repeating paint for the current tile dimensions. */
	pattern?: CanvasPattern
}


/** Native paths and resource versions belong to a single renderer. */
export class CanvasResources {

	/** Geometry identity changes for scale-dependent outlines and revealed paths. */
	private paths = new WeakMap<Shape, PathEntry>()

	/** Consumer snapshots permit release after removal or replacement. */
	private references = new ResourceReferences<PaintElement>({
		acquire: resource => this.counts.set(resource, (this.counts.get(resource) ?? 0) + 1),
		release: resource => this.release(resource),
	})

	/** Count distinct elements, including offscreen consumers. */
	private counts = new Map<PaintResource, number>()

	/** Native handles can be shared by all elements of the same target. */
	private clips = new PaintResourceCache<Path2D>()
	private gradients = new PaintResourceCache<CanvasGradient>()
	private rasters = new PaintResourceCache<RasterEntry>(entry => entry.surface.dispose())

	/** Independent content trees use the same painter and temporary surface pool. */
	private paintContent: PaintContent

	constructor(paintContent: PaintContent) {
		this.paintContent = paintContent
	}

	/** Update references even when the affected area lies outside the bitmap. */
	sync(scene: PaintScene) {
		for (let node of scene.removedNodes) {
			this.references.update(node, null)

			if (node.isShape()) {
				this.paths.delete(node)
			}
		}

		for (let [node, flags] of scene.dirtyNodes) {
			if (flags & PaintDirty.Style) {
				this.references.update(node, node.$resources)
			}

			if (node.isShape() && flags & (PaintDirty.Geometry | PaintDirty.RenderGeometry)) {
				this.paths.delete(node)
			}
		}
	}

	/** Clear native state on the last release without scanning unchanged branches. */
	private release(resource: PaintResource) {
		let count = this.counts.get(resource)! - 1
		if (count) {
			this.counts.set(resource, count)
		}
		else {
			this.counts.delete(resource)
			this.clips.delete(resource)
			this.gradients.delete(resource)
			this.rasters.delete(resource)
		}
	}

	/** Rebuild for changed geometry, including explicit in-place invalidation. */
	pathEntry(shape: Shape, view: Matrix, transform?: Matrix): PathEntry | null {
		let entry = this.paths.get(shape)
		
		if (shape.isRect() || shape.isCircle() || shape.isEllipse() || Line.canDrawEndpoints(shape)) {
			if (entry) {
				return entry
			}

			let path = primitivePath(shape)
			if (!path) {
				return null
			}

			entry = {geometry: null, path}
			this.paths.set(shape, entry)
			
			return entry
		}

		let geometry = getShapeRenderPath(shape, view, transform)
		if (!geometry) {
			return null
		}

		if (entry?.geometry !== geometry) {
			entry = {geometry, path: createCanvasPath(geometry)}
			this.paths.set(shape, entry)
		}

		return entry
	}

	/** Clip paths also support the empty path. */
	clip(resource: ClipPath): Path2D {
		return this.clips.get(resource, clip => createCanvasPath(clip.path))
	}

	/** Gradients use local coordinates. Pattern resolution includes the device scale. */
	paint(
		context: CanvasRenderingContext2D,
		source: PaintSource,
		transform: Matrix
	): string | CanvasGradient | CanvasPattern | null {
		if (typeof source === 'string' || source === null) {
			return source === 'none' ? null : source
		}

		if (source.isPattern()) {
			return this.pattern(context, source, getRenderScale(transform))
		}

		return this.gradients.get(source, gradient => createGradient(context, gradient))
	}

	/** Keep tile pixels separate from scratch surfaces until their resource changes. */
	private pattern(context: CanvasRenderingContext2D, source: Pattern, scale: number): CanvasPattern | null {
		if (source.width <= 0 || source.height <= 0) {
			return null
		}

		let width = Math.ceil(source.width * scale)
		let height = Math.ceil(source.height * scale)
		let sx = width / source.width
		let sy = height / source.height
		let entry = this.raster(context, source, new Box(0, 0, width, height), Matrix.i().scale(sx, sy))

		if (!entry.pattern) {
			let pattern = context.createPattern(entry.surface.el, 'repeat')
			if (!pattern) {
				return null
			}

			pattern.setTransform({a: 1 / sx, d: 1 / sy, e: source.x, f: source.y})
			entry.pattern = pattern
		}

		return entry.pattern
	}

	/** A mask includes local placement, destination origin and the exact clipped extent. */
	mask(context: CanvasRenderingContext2D, source: Mask, area: Box, transform: Matrix): HTMLCanvasElement {
		return this.raster(context, source, area, transform).surface.el
	}

	/** Commit the sampling key only after drawing succeeds, so interrupted work is retried. */
	private raster(context: CanvasRenderingContext2D, source: Mask | Pattern, area: Box, view: Matrix): RasterEntry {
		let entry = this.rasters.get(source, () => ({
			surface: new CanvasSurface(context.canvas.ownerDocument.createElement('canvas')),
		}))

		let {surface} = entry
		if (entry.view?.equals(view) && surface.x === area.x && surface.y === area.y
			&& surface.el.width === area.width && surface.el.height === area.height) {
			return entry
		}

		entry.view = undefined
		entry.pattern = undefined
		surface.resize(area.width, area.height)
		surface.x = area.x
		surface.y = area.y
		surface.context.clearRect(0, 0, area.width, area.height)

		this.paintContent(surface, source.content, view)

		if (source.isMask() && source.mode === 'luminance') {
			applyLuminance(surface.context)
		}

		entry.view = view
		return entry
	}

	/** Release every native resource, including persistent pattern and mask surfaces. */
	clear() {
		this.references.clear()
		this.paths = new WeakMap()
		this.counts.clear()
		this.clips.clear()
		this.gradients.clear()
		this.rasters.clear()
	}
}
