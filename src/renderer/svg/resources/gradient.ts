import {Gradient, LinearGradient, RadialGradient} from '../../../elements'
import {createSVG, setAttribute, trimChildren} from '../helpers/attributes'


/** Coordinates are local user units. Keep duplicate stops in their authored order. */
export function updateGradient(el: SVGElement, gradient: Gradient) {
	setAttribute(el, 'gradientUnits', 'userSpaceOnUse')
	if (gradient instanceof LinearGradient) {
		for (let key of ['x1', 'y1', 'x2', 'y2'] as const) {
			setAttribute(el, key, gradient[key])
		}
	}
	else if (gradient instanceof RadialGradient) {
		for (let key of ['cx', 'cy', 'r', 'fx', 'fy', 'fr'] as const) {
			setAttribute(el, key, gradient[key])
		}
	}

	let index = 0
	for (let stop of gradient.colorStops) {
		let child = el.children[index++] ?? el.appendChild(createSVG(el, 'stop'))
		setAttribute(child, 'offset', stop.offset)
		setAttribute(child, 'stop-color', stop.color)
		setAttribute(child, 'stop-opacity', stop.opacity ?? null)
	}

	trimChildren(el, index)
}
