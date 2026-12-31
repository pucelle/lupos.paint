import {Vector, type Coord} from 'ff-kit'


/** Continue moving viewport after quickly panning end. */
export class InertialMovement {

	/** The recent pointer positions in view pixels and their timestamps in milliseconds. */
	private samples: {point: Coord, time: number}[] = []

	/** Start a fresh gesture. */
	reset() {
		this.samples.length = 0
	}

	/** Discard stale movement before estimating release velocity. */
	add(point: Coord, time: number) {
		this.samples.push({point, time})
		while (time - this.samples[0].time > 100) {
			this.samples.shift()
		}
	}

	/** Cubic deceleration starts at three times the average velocity. */
	resolve(acceleration = 0.003, now = performance.now()): {duration: number; offset: Vector} | null {
		let first = this.samples[0]
		let last = this.samples.at(-1)

		if (!last || acceleration <= 0 || now - last.time > 100 || last.time <= first.time) {
			return null
		}

		let dt = Math.max(8, last.time - first.time)
		let x = (last.point.x - first.point.x) / dt
		let y = (last.point.y - first.point.y) / dt
		let duration = Math.min(900, Math.hypot(x, y) / acceleration)
		
		return duration ? {duration, offset: new Vector(x * duration / 3, y * duration / 3)} : null
	}
}
