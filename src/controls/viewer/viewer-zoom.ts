import {NumberUtils} from 'ff-kit'
import type {ViewerOptions} from './types'


/** Prefer integers and reciprocal stops within half a discrete zoom step. */
export function getNextZoom(current: number, direction: number, options: ViewerOptions): number {
	let step = options.zoomStep && options.zoomStep > 1 ? options.zoomStep : 1.25
	let next = current * step ** direction

	if (options.zoomRounded !== false && current > 0) {
		let boundary = current * Math.sqrt(step) ** direction
		let round = direction > 0 ? Math.ceil : Math.floor
		let stop = boundary >= 1 ? round(boundary) : -1 / round(-1 / boundary)
		
		if ((current - 1) * (next - 1) <= 0 && current !== 1) {
			next = 1
		}
		else if (stop > 0 && Math.abs(Math.log(stop / next)) <= Math.log(step) / 2) {
			next = stop
		}
	}

	return clampZoom(next, options)
}


/** Returns the zoom level within the limits used by both direct and stepped zooms. */
export function clampZoom(zoom: number, options: ViewerOptions): number {
	return NumberUtils.clamp(zoom, options.minZoom ?? 0.1, options.maxZoom ?? 10)
}
