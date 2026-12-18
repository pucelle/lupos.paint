import type {PaintScene} from '../../core'
import {ViewDirty} from '../view-dirty'
import {PaintViewRenderer, PaintViewRendererOptions} from '../view-renderer'
import {CanvasExportOptions, exportCanvas} from './canvas-export'
import {CanvasPainter} from './canvas-painter'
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

	/** Changing resolution leaves logical dimensions and pointer coordinates intact. */
	get pixelRatio() {
		return this.ratio
	}

	set pixelRatio(value: number) {
		if (this.ratio !== value) {
			this.ratio = checkPixelRatio(value)
			this.invalidate(ViewDirty.Size)
		}
	}

	/** Force complete repaints when comparing or diagnosing incremental updates. */
	get partialRendering() {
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

		this.painter.render(this.surface, scene, this, changes)
	}

	/** Detaching releases cached pixels without destroying the caller's host. */
	protected reset() {
		this.painter.clear()
		this.pool.clear()
		this.surface.context.clearRect(0, 0, this.el.width, this.el.height)
	}

	/** Draw a detached, full-detail bitmap directly from settled nodes. */
	async exportCanvas(options: CanvasExportOptions = {}) {
		let root = await this.prepareExport(options)
		let background = options.background === undefined ? this.background : options.background

		return exportCanvas(this.el.ownerDocument, root, this.viewport, {...options, background})
	}

	/** Encode with the browser's native PNG, JPEG or WebP encoder. */
	async exportBlob(options: CanvasExportOptions = {}) {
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
function checkPixelRatio(value: number) {
	if (!Number.isFinite(value) || value <= 0) {
		throw new RangeError('Expected a positive pixel ratio.')
	}
	return value
}
