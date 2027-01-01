import {Box, Matrix} from 'ff-kit'
import type {PaintElement, PaintGroup, PaintScene} from '../../core'
import {CHILD_BLOCK_SIZE} from '../../core/nodes/child-blocks'
import {PaintDamage, ViewportCuller} from '../helpers'
import {getDetailBlock} from '../helpers/details'
import {FitBounds} from '../helpers/fit-bounds'
import {ViewDirty} from '../view-dirty'
import type {CanvasRenderer} from './canvas-renderer'
import {CanvasResources} from './canvas-resources'
import {paintImage} from './elements/image'
import {isTranslation} from '../../core/nodes/relative-transform'
import {paintShape, type CanvasDrawState} from './elements/shape'
import {paintText} from './elements/text'
import {CanvasSurface} from './helpers/surface'
import {CanvasSurfacePool} from './helpers/surface-pool'


/** Settings for one draw, including the absolute scene-to-bitmap transform. */
interface Frame {

	/** Valid only for draws sharing the outer save and restore pair. */
	state?: CanvasDrawState

	/** Physical pixel grid shared by the main and temporary surfaces. */
	view: Matrix

	/** Scene-space region to revisit for a partial draw. */
	damage?: Box

	/** Cached extents of graphics and branches in scene coordinates. */
	bounds: (node: PaintElement) => Readonly<Box> | null

	/** Honor ancestor effects when exporting a single subtree. */
	branch?: Map<PaintElement, PaintElement>

	/** Replace fine details in the live overview only. */
	simplified?: boolean

	/** Viewport rejection, independent of the bitmap damage clip. */
	culler?: ViewportCuller
}


/** Traverse the retained tree in sibling order, drawing only intersecting branches. */
export class CanvasPainter {

	/** Scratch surfaces are shared recursively, including resource subtrees. */
	private pool: CanvasSurfacePool

	/** Each resource scene has its own native dependencies. */
	readonly resources = new CanvasResources((surface, root, view) => {
		let painter = new CanvasPainter(this.pool)
		try {
			painter.snapshot(surface, root, view)
		}
		finally {
			painter.clear()
		}
	})

	/** Conservative extent of this target's last successful draw. */
	readonly damage = new PaintDamage()

	/** Scene-space limits for explicitly bounded views. */
	private culler = new ViewportCuller()

	constructor(pool: CanvasSurfacePool) {
		this.pool = pool
	}

	/** Always advance damage history, including the initial draw and offscreen mutations. */
	render(surface: CanvasSurface, scene: PaintScene, renderer: CanvasRenderer, changes: ViewDirty) {
		let view = renderer.viewport.transform.scale(renderer.pixelRatio)
		let full = !renderer.partialRendering || !!changes || !scene.dirtyNodes.size && !scene.removedNodes.size

		this.resources.sync(scene)
		if (changes & ViewDirty.Redraw) {
			this.damage.clear()
		}

		let changed = this.damage.update(scene, view, full)
		let bitmap = new Box(0, 0, surface.el.width, surface.el.height)
		let area = bitmap

		if (!full) {
			if (!changed) {
				return
			}

			area = CanvasSurface.getPixelBounds(view.transformBox(changed)).intersectSelf(bitmap)
			
			if (area.width > 0 && area.height > 0) {
				area = this.expandDamage(scene.root, area, bitmap, view)
			}
		}

		if (area.width <= 0 || area.height <= 0) {
			return
		}

		let visible = renderer.culling ? renderer.viewport.visibleBox : null
		this.culler.update(visible)
		
		let damage = area !== bitmap && view.getDeterminant()
			? view.inverse().transformBox(area.expand(1))
			: undefined

		this.paint(surface, scene.root, area, renderer.background, {
			view,
			damage,
			simplified: renderer.simplifyDetails,
			culler: visible ? this.culler : undefined,
			bounds: node => this.damage.$getBounds(node),
		})
	}

	/**
	 * Clipping through a native curve can change edge coverage even away from the clip.
	 * Include crossing paths, falling back to a full draw for large or cascading overlaps.
	 */
	private expandDamage(root: PaintElement, area: Box, bitmap: Box, view: Matrix): Box {
		if (!view.getDeterminant()) {
			return bitmap
		}

		let inverse = view.inverse()
		for (let i = 0; i < 3 && area.width * area.height < bitmap.width * bitmap.height * 0.75; i++) {
			let previous = area.clone()
			let test = inverse.transformBox(previous.expand(1))
			this.includeCrossingPaths(root, area, test, view)
			area.intersectSelf(bitmap)
			if (area.equals(previous)) {
				return area
			}
		}

		return bitmap
	}

	/** Axis-aligned flat rectangles, including full-scene backgrounds, can be split safely. */
	private includeCrossingPaths(node: PaintElement, area: Box, test: Box, view: Matrix) {
		let box = this.damage.$getBounds(node)
		if (!box || !test.isIntersectWith(box) || node.mask || node.$effectiveOpacity < 1) {
			return
		}

		if (node.isGroup() && !node.clipPath) {
			this.forEachVisibleChild(node, test, undefined, child => this.includeCrossingPaths(child, area, test, view))
		}
		else if (node.isShape() || node.clipPath) {
			if (node.isRect() && !node.clipPath && !node.rx && !node.ry && !node.stroke
				&& !node.worldTransform.b && !node.worldTransform.c && !view.b && !view.c) {
				return
			}

			area.unionSelf(CanvasSurface.getPixelBounds(view.transformBox(box)))
		}
	}

	/** Draw only the requested branch with all ancestor transforms, masks and opacity. */
	snapshot(surface: CanvasSurface, root: PaintElement, view: Matrix, background: string | null = null) {
		let bounds = new FitBounds()
		bounds.subtree(root, view)
		let branch = new Map<PaintElement, PaintElement>()
		let first = root
		while (first.parent) {
			branch.set(first.parent, first)
			first = first.parent
		}

		let area = new Box(surface.x, surface.y, surface.el.width, surface.el.height)
		this.paint(surface, first, area, background, {
			view,
			branch,
			bounds: node => bounds.get(branch.has(node) ? root : node),
		})
	}

	/** Clear and clip in device pixels before applying any element transforms. */
	private paint(surface: CanvasSurface, root: PaintElement, area: Box, background: string | null, frame: Frame) {
		let context = surface.context
		context.save()
		try {
			context.resetTransform()
			frame.state = {transform: Matrix.i()}
			let clip = new Path2D()
			clip.rect(area.x - surface.x, area.y - surface.y, area.width, area.height)
			context.clip(clip)
			context.clearRect(0, 0, surface.el.width, surface.el.height)
			if (background) {
				context.fillStyle = background
				context.fill(clip)
			}

			if (frame.view.getDeterminant()) {
				this.visit(surface, root, frame)
			}
		}
		finally {
			context.restore()
		}
	}

	/** Skip whole groups only when their painted union, including overflow, is outside. */
	private visit(surface: CanvasSurface, node: PaintElement, frame: Frame) {
		let box = frame.bounds(node)
		if (!box || frame.damage && !frame.damage.isIntersectWith(box) || frame.culler && !frame.culler.includes(box)) {
			return
		}

		// Children use absolute transforms, so a plain group needs no separate canvas state.
		if (node.isGroup() && !node.clipPath && !node.mask && node.$effectiveOpacity === 1) {
			if (node.worldTransform.getDeterminant()) {
				this.visitChildren(surface, node, frame)
			}
			return
		}

		let transform = frame.view.isI() ? node.worldTransform : node.worldTransform.preMultiply(frame.view)
		if (!transform.getDeterminant()) {
			return
		}

		if (node.mask || node.$effectiveOpacity < 1) {
			// Keep layer origins stable so a damage edge cannot change curve rasterization.
			let extent = new Box(surface.x, surface.y, surface.el.width, surface.el.height)
			let region = CanvasSurface.getPixelBounds(frame.view.transformBox(box)).intersectSelf(extent)
			
			if (region.width > 0 && region.height > 0) {
				this.composite(surface, node, region, transform, frame)
			}
		}
		else {
			this.draw(surface, node, transform, frame)
		}
	}

	/**
	 * Visits the group's children,
	 * restricting traversal to the selected branch during a partial export.
	 */
	private visitChildren(surface: CanvasSurface, group: PaintGroup, frame: Frame) {
		let selected = frame.branch?.get(group)
		if (selected) {
			this.visit(surface, selected, frame)
		}
		else if (frame.branch) {
			for (let child of group.children) {
				this.visit(surface, child, frame)
			}
		}
		else {
			this.forEachVisibleChild(
				group,
				frame.damage,
				frame.culler,
				child => this.visit(surface, child, frame)
			)
		}
	}

	/**
	 * Skips ranges outside the visible area
	 * before checking individual children for damage or painting.
	 */
	private forEachVisibleChild(
		group: PaintGroup,
		damage: Box | undefined,
		culler: ViewportCuller | undefined,
		visit: (child: PaintElement) => void
	) {
		let children = group.children
		let blocks = (damage || culler) && this.damage.$getBlocks(group)

		if (!blocks) {
			for (let child of children) {
				visit(child)
			}
			return
		}

		for (let i = 0; i < blocks.length; i++) {
			let box = blocks[i]
			if (!box || damage && !damage.isIntersectWith(box) || culler && !culler.includes(box)) {
				continue
			}

			let end = Math.min((i + 1) * CHILD_BLOCK_SIZE, children.length)

			for (let j = i * CHILD_BLOCK_SIZE; j < end; j++) {
				visit(children[j])
			}
		}
	}

	/** Isolate the entire element, including overlapping fills, strokes and descendants. */
	private composite(surface: CanvasSurface, node: PaintElement, area: Box, transform: Matrix, frame: Frame) {
		let layer = this.pool.acquire(area)
		try {
			this.draw(layer, node, transform, frame)
			if (node.mask) {
				let mask = this.resources.mask(layer.context, node.mask, area, transform)
				layer.context.globalCompositeOperation = 'destination-in'
				layer.context.drawImage(mask, 0, 0)
			}

			let context = surface.context
			context.save()
			try {
				context.resetTransform()
				context.globalAlpha = node.$effectiveOpacity
				context.drawImage(layer.el, area.x - surface.x, area.y - surface.y)
			}
			finally {
				context.restore()
			}
		}
		finally {
			this.pool.release(layer)
		}
	}

	/** Absolute transforms preserve inherited clips and avoid applying ancestor opacity twice. */
	private draw(surface: CanvasSurface, node: PaintElement, transform: Matrix, frame: Frame) {
		let context = surface.context
		let clip = node.clipPath

		let state = frame.state

		let isolated = clip || node.mask || node.$effectiveOpacity !== 1 || !node.isShape()
			|| node.fillOpacity !== 1 || node.stroke && (!state || typeof node.stroke !== 'string'
				|| node.strokeOpacity !== 1 || node.strokeDashArray.length || !isTranslation(transform)
				|| node.fill && typeof node.fill !== 'string')

		if (isolated) {
			context.save()
			frame.state = undefined
		}
		try {
			let {a, b, c, d, e, f} = transform

			// Pixel-aligned solid rectangles can use the active identity transform directly.
			if (frame.state?.transform.isI() && node.isRect() && !node.stroke && !node.rx && !node.ry
				&& typeof node.fill === 'string' && node.fill && node.fill !== 'none'
				&& isTranslation(transform) && Number.isInteger(e) && Number.isInteger(f)
				&& Number.isInteger(node.actualWidth) && Number.isInteger(node.actualHeight)
			) {
				if (node.actualWidth > 0 && node.actualHeight > 0) {
					context.globalAlpha = 1
					context.fillStyle = node.fill
					context.fillRect(e - surface.x, f - surface.y, node.actualWidth, node.actualHeight)
				}
				return
			}

			if (!frame.state?.transform.equals(transform)) {
				context.setTransform(a, b, c, d, e - surface.x, f - surface.y)
				
				if (frame.state) {
					frame.state.transform = transform
				}
			}
			if (clip) {
				context.clip(this.resources.clip(clip), clip.fillRule)
			}

			if (node.isGroup()) {
				this.visitChildren(surface, node, frame)
			}
			else if (node.isShape()) {
				paintShape(context, node, frame.view, transform, this.resources, frame.state)
			}
			else if (frame.simplified && (node.isImage() || node.isTextBlock())) {
				let {box, fill} = getDetailBlock(node)
				if (box) {
					context.fillStyle = fill
					context.fillRect(box.x, box.y, box.width, box.height)
				}
			}
			else if (node.isTextBlock()) {
				paintText(context, node)
			}
			else if (node.isImage()) {
				paintImage(context, node)
			}
			else if (node.isGraphic()) {
				throw new TypeError('Unsupported Canvas graphic: ' + node.constructor.name)
			}
		}
		finally {
			if (isolated) {
				frame.state = state
				context.restore()
			}
		}
	}

	/** Release history and native handles independently of the shared scratch pool. */
	clear() {
		this.resources.clear()
		this.damage.clear()
		this.culler = new ViewportCuller()
	}
}
