import {Box, Coord, Matrix, Point} from 'ff-kit'
import {PaintDirty, type PaintElement, PaintScene} from '../../core'
import {ViewDirty} from '../view-dirty'
import {PaintViewRenderer, PaintViewRendererOptions} from '../view-renderer'
import {CanvasExportOptions, exportCanvas} from './canvas-export'
import {CanvasPainter} from './canvas-painter'
import {CanvasHitTester} from './helpers/hit-tester'
import {CanvasSurface} from './helpers/surface'
import {CanvasSurfacePool} from './helpers/surface-pool'


/** Settings for a live Canvas 2D view. */
export interface CanvasRendererOptions extends PaintViewRendererOptions {

	/** Physical pixels per logical unit, defaulting to the host's device scale. */
	pixelRatio?: number

	/** Repaint the union of changed extents. Enabled by default. */
	partialRendering?: boolean
}


/** A live bitmap target. Only the scene scheduler can advance its displayed frame. */
export class CanvasRenderer extends PaintViewRenderer<HTMLCanvasElement> {

	/** Visible retained bitmap. */
	private surface: CanvasSurface

	/** Temporary compositing surfaces local to this target. */
	private pool: CanvasSurfacePool

	/** Native caches and drawing state. */
	private painter: CanvasPainter

	/** Resolution for the next presentation. */
	private ratio: number

	/** Whether to clip incremental redraws. */
	private partial: boolean

	constructor(el?: HTMLCanvasElement, options: CanvasRendererOptions = {}) {
		let host = el ?? document.createElement('canvas')
		super(host, {
			...options,
			width: options.width ?? (host.clientWidth || host.width),
			height: options.height ?? (host.clientHeight || host.height),
		})

		this.ratio = checkPixelRatio(options.pixelRatio ?? host.ownerDocument.defaultView?.devicePixelRatio ?? 1)
		this.partial = options.partialRendering ?? true
		this.surface = new CanvasSurface(host)
		this.pool = new CanvasSurfacePool(host.ownerDocument)
		this.painter = new CanvasPainter(this.pool)
	}

	/** Created on the first query, even for a non-interactive canvas. */
	private tester?: CanvasHitTester

	/** Convert the CSS content box without applying backing-store pixel scaling. */
	private contentBox(): Box {
		let rect = this.el.getBoundingClientRect()
		let style = this.el.ownerDocument.defaultView!.getComputedStyle(this.el)
		let sx = rect.width / this.el.offsetWidth
		let sy = rect.height / this.el.offsetHeight
		let left = parseFloat(style.paddingLeft) || 0
		let top = parseFloat(style.paddingTop) || 0

		return new Box(
			rect.left + (this.el.clientLeft + left) * sx,
			rect.top + (this.el.clientTop + top) * sy,
			(this.el.clientWidth - left - (parseFloat(style.paddingRight) || 0)) * sx,
			(this.el.clientHeight - top - (parseFloat(style.paddingBottom) || 0)) * sy
		)
	}

	/** Logical units exclude backing-store scaling, borders and padding. */
	get viewToClientTransform(): Matrix | null {
		let box = this.contentBox()
		if (!box.width || !box.height || !this.width || !this.height) {
			return null
		}

		return new Matrix(box.width / this.width, 0, 0, box.height / this.height, box.x, box.y)
	}

	/** Query live geometry after layout, without touching the destination bitmap. */
	hitTest(point: Coord): PaintElement | null {
		if (!this.$readyForInput || !this.localBox.containsPoint(new Point(point.x, point.y))) {
			return null
		}

		return this.hitScene(this.viewport.viewToScene(point))
	}

	/** Returns the picked element, reusing input coordinates unless the renderer overrides picking. */
	protected override pick(point: Coord, scenePoint?: Point): PaintElement | null {
		if (scenePoint && this.hitTest === CanvasRenderer.prototype.hitTest) {
			return this.hitScene(scenePoint)
		}
		
		return this.hitTest(point)
	}

	/** Returns the hit at a scene point for both manual and native input. */
	private hitScene(point: Point): PaintElement | null {
		this.tester ??= new CanvasHitTester(this, this.painter)
		return this.tester.hit(this.scene!.root, point, this.simplifyDetails)
	}

	/** Changing resolution leaves logical dimensions and pointer coordinates intact. */
	get pixelRatio(): number {
		return this.ratio
	}

	set pixelRatio(value: number) {
		if (this.ratio !== value) {
			this.ratio = checkPixelRatio(value)
			this.invalidate(ViewDirty.Size)
		}
	}

	/** Force complete repaints when comparing or diagnosing incremental updates. */
	get partialRendering(): boolean {
		return this.partial
	}

	set partialRendering(value: boolean) {
		if (value !== this.partial) {
			this.partial = value
			this.invalidate()
		}
	}

	/** Coalesce logical and backing resolution changes without clearing a deferred view. */
	override resize(width: number, height: number, pixelRatio = this.ratio) {
		this.pixelRatio = pixelRatio
		super.resize(width, height)
	}

	/** Apply target changes before reading current scene geometry. */
	protected draw(scene: PaintScene, changes: ViewDirty) {
		if (changes & ViewDirty.Size) {
			this.el.style.width = this.width + 'px'
			this.el.style.height = this.height + 'px'
			this.surface.resize(Math.ceil(this.width * this.ratio), Math.ceil(this.height * this.ratio))
		}

		if (changes || scene.removedNodes.size || !scene.dirtyNodes.size || !this.onlyInteractionChanged(scene)) {
			this.painter.render(this.surface, scene, this, changes)
		}

		this.tester?.update(scene, this)
	}

	/** Do not repaint when only hit eligibility or a cursor changed. */
	private onlyInteractionChanged(scene: PaintScene): boolean {
		for (let flags of scene.dirtyNodes.values()) {
			if (flags & ~PaintDirty.Interaction) {
				return false
			}
		}
		return true
	}

	/** Detaching releases cached pixels without destroying the caller's host. */
	protected reset() {
		this.tester = undefined
		this.painter.clear()
		this.pool.clear()
		this.surface.context.clearRect(0, 0, this.el.width, this.el.height)
	}

	/** Draw a detached, full-detail bitmap directly from settled nodes. */
	async exportCanvas(options: CanvasExportOptions = {}): Promise<HTMLCanvasElement> {
		let root = await this.prepareExport(options)
		let background = options.background === undefined ? this.background : options.background

		return exportCanvas(this.el.ownerDocument, root, this.viewport, {...options, background})
	}

	/** Encode with the browser's native PNG, JPEG or WebP encoder. */
	async exportBlob(options: CanvasExportOptions = {}): Promise<Blob> {
		let canvas = await this.exportCanvas(options)
		
		return new Promise<Blob>((resolve, reject) => {
			canvas.toBlob(blob => {
				if (blob) {
					resolve(blob)
				}
				else {
					reject(new Error('Canvas image encoding failed.'))
				}
			}, options.type ?? 'image/png', options.quality)
		})
	}
}


/** Backing dimensions and transformation scale must agree. */
function checkPixelRatio(value: number): number {
	if (!Number.isFinite(value) || value <= 0) {
		throw new RangeError('Expected a positive pixel ratio.')
	}
	return value
}
