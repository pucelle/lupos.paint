import {FrameLoop} from 'lupos'
import {NumberUtils, type Coord} from 'ff-kit'
import type {PaintView} from '../view'
import type {EdgeScrollOptions} from './types'


/** Scrolls a view while the pointer remains near a viewport edge. */
export class EdgeScroll {

	/** The frame loop active while the pointer remains in an edge band. */
	private loop?: FrameLoop

	/** The signed camera movement per millisecond in logical pixels. */
	private velocity = {x: 0, y: 0}

	/** Updates the scroll velocity without restarting the initial delay. */
	update(view: PaintView, point: Coord, options: EdgeScrollOptions, moved: () => void) {
		let size = options.edgeSize ?? 30
		if (options.autoScroll === false || size <= 0) {
			this.cancel()
			return
		}

		let speed = (options.edgeSpeed ?? 800) / 1000
		this.velocity.x = edgeRate(point.x, view.renderer.width, size) * speed
		this.velocity.y = edgeRate(point.y, view.renderer.height, size) * speed

		if (!this.velocity.x && !this.velocity.y) {
			this.cancel()
		}
		else if (!this.loop) {
			let previous = options.edgeDelay ?? 0

			this.loop = new FrameLoop(time => {
				if (time <= previous) {
					return
				}

				let dt = Math.min(time - previous, 50)
				previous = time

				if (view.viewer.$scrollBy(this.velocity.x * dt, this.velocity.y * dt)) {
					moved()
				}
				else {
					this.cancel()
				}
			})

			this.loop.start()
		}
	}

	/** Stop on release, cancellation or reaching the camera limit. */
	cancel() {
		this.loop?.cancel()
		this.loop = undefined
	}
}


/** Returns the signed fraction of maximum speed along one viewport axis. */
function edgeRate(value: number, extent: number, size: number): number {
	let start = Math.max(0, 1 - value / size)
	let end = Math.max(0, 1 - (extent - value) / size)
	
	return NumberUtils.clamp(start - end, -1, 1)
}
