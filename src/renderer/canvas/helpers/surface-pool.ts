import type {Box} from 'ff-kit'
import {CanvasSurface} from './surface'


/** At most 16 MiB of idle RGBA storage per target. */
const MAX_IDLE_PIXELS = 4 * 1024 * 1024


/** Reuse scratch bitmaps only after their outer composite has completed. */
export class CanvasSurfacePool {

	/** Allocate from the host document, including inside iframes. */
	private document: Document

	/** Most recently used surfaces are at the end. */
	private idle: CanvasSurface[] = []

	/** Total retained pixel count. */
	private pixels = 0

	constructor(document: Document) {
		this.document = document
	}

	/** Exact dimensions keep destination-in masks and pixel reads within the active area. */
	acquire(area: Box): CanvasSurface {
		let {width, height} = area
		let index = this.idle.findLastIndex(item => item.el.width === width && item.el.height === height)
		let surface: CanvasSurface

		if (index < 0) {
			surface = new CanvasSurface(this.document.createElement('canvas'))
			surface.resize(width, height)
		}
		else {
			surface = this.idle.splice(index, 1)[0]
			this.pixels -= width * height

			// Reset the origin-clean flag too if an external image tainted a previous frame.
			if (surface.context.reset) {
				surface.context.reset()
			}
			else {
				surface.el.width = width
			}
		}

		surface.x = area.x
		surface.y = area.y
		return surface
	}

	/** Evict old entries eagerly instead of keeping a cleanup timer running. */
	release(surface: CanvasSurface) {
		let pixels = surface.el.width * surface.el.height
		if (pixels > MAX_IDLE_PIXELS) {
			surface.dispose()
			return
		}

		this.pixels += pixels
		this.idle.push(surface)
		
		while (this.pixels > MAX_IDLE_PIXELS || this.idle.length > 16) {
			let old = this.idle.shift()!
			this.pixels -= old.el.width * old.el.height
			old.dispose()
		}
	}

	/** Drop all idle native memory when detaching. */
	clear() {
		for (let surface of this.idle) {
			surface.dispose()
		}

		this.idle.length = 0
		this.pixels = 0
	}
}
