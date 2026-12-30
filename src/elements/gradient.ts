import {PaintResourceFlags} from '../core/paint-types'
import {ObjectUtils} from 'ff-kit'
import {PaintResource} from '../core'


/** Position and color of a gradient stop. Offsets range from zero to one. */
export interface GradientStop {

	/** Relative position along the gradient. */
	readonly offset: number

	/** Color at the stop. */
	readonly color: string

	/** Optional alpha multiplier. */
	readonly opacity?: number
}


/** Both gradient kinds snapshot their stops and preserve repeated offsets. */
export abstract class Gradient extends PaintResource {

	/** Shared resource category. */
	override get resourceFlags(): PaintResourceFlags {
		return PaintResourceFlags.Gradient
	}

	/** Ordered, immutable stops used by all drawing targets. */
	private stops: readonly GradientStop[] = []

	constructor(stops: readonly GradientStop[] = []) {
		super()
		this.colorStops = stops
	}

	/** Replace the list to update every live consumer. */
	get colorStops(): readonly GradientStop[] {
		return this.stops
	}

	set colorStops(value: readonly GradientStop[]) {
		if (!ObjectUtils.deepEqual(this.stops, value)) {
			this.stops = Object.freeze(value.map(stop => Object.freeze({...stop})))
			this.invalidate()
		}
	}
}
