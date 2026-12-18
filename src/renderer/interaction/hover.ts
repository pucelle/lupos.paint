import type {PaintElement} from '../../core'
import {PaintEventPosition, PaintInteractEvents, PaintMouseEvent, PaintPointerEvent} from '../../events'
import type {PaintViewRenderer} from '../view-renderer'
import {ancestors, dispatch} from './dispatch'


/** Compare logical paths, including reparenting and transitions between native text spans. */
export function changeHover(
	view: PaintViewRenderer,
	input: MouseEvent,
	position: PaintEventPosition,
	previous: PaintElement[],
	next: PaintElement[]
) {
	let from = previous[0] ?? null
	let to = next[0] ?? null
	let i = previous.length
	let j = next.length
	while (i && j && previous[i - 1] === next[j - 1]) {
		i--
		j--
	}

	/** Translate one boundary without forwarding the native event a second time. */
	function emit(suffix: string, target: PaintElement, related: PaintElement | null, path?: PaintElement[]) {
		let pointer = input.type.startsWith('pointer')
		let type = ((pointer ? 'pointer' : 'mouse') + suffix) as keyof PaintInteractEvents
		let event = pointer
			? new PaintPointerEvent(view, input as PointerEvent, type, target, position, related)
			: new PaintMouseEvent(view, input, type, target, position, related)

		dispatch(event, path ?? [target])
	}

	if (from && from !== to) {
		emit('out', from, to, previous)
	}
	for (let index = 0; index < i; index++) {
		emit('leave', previous[index], to)
	}

	if (to && from !== to) {
		emit('over', to, from, next)
	}
	while (j) {
		emit('enter', next[--j], from)
	}
}


/** Down and up on different logical elements activate their nearest shared ancestor. */
export function commonTarget(path: PaintElement[], end: PaintElement) {
	let up = ancestors(end)
	return path.find(node => up.includes(node))
}
