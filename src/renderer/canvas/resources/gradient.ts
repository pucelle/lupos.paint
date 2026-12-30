import {Color, NumberUtils} from 'ff-kit'
import type {LinearGradient, RadialGradient} from '../../../elements'


/** Native gradients are expressed in the current element's local user units. */
export function createGradient(
	context: CanvasRenderingContext2D,
	source: LinearGradient | RadialGradient
): CanvasGradient {
	let gradient = source.isLinearGradient()
		? context.createLinearGradient(source.x1, source.y1, source.x2, source.y2)
		: context.createRadialGradient(source.fx, source.fy, source.fr, source.cx, source.cy, source.r)

	let previous = 0

	for (let {offset, color, opacity} of source.colorStops) {

		// Preserve stop order and duplicate offsets as SVG does.
		previous = NumberUtils.clamp(offset, previous, 1)
		
		if (opacity !== undefined && opacity !== 1) {
			context.save()
			context.fillStyle = color

			let normalized = Color.fromString(context.fillStyle)
			context.restore()
			
			if (normalized) {
				color = normalized.alpha(normalized.a * opacity).toString()
			}
		}

		gradient.addColorStop(previous, color)
	}

	return gradient
}
