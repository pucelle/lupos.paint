import type {PaintElement} from '../../core'
import type {PaintElementEvent} from '../../events'
import {isLeaving} from '../../transitions/removal'


/** Eligibility of a single branch, including pending template removal. */
export function acceptsInput(node: PaintElement, native = false): boolean {
	return (native || node.worldVisible) && node.worldOpacity > 0 && !node.disabled
		&& !!node.worldTransform.getDeterminant() && !isLeaving(node)
}


/** Validate a retained target even between presentations. */
export function eligible(node: PaintElement, native = false): boolean {
	for (let item: PaintElement | null = node; item; item = item.parent) {
		if (!acceptsInput(item, native)) {
			return false
		}
	}

	return true
}


/** Snapshot parents before a listener can change the tree. */
export function ancestors(node: PaintElement | null): PaintElement[] {
	let path: PaintElement[] = []
	while (node) {
		path.push(node)
		node = node.parent
	}

	return path
}


/** Only native input bubbles. EventFirer still owns registration, scope and once. */
export function dispatch(event: PaintElementEvent, path = ancestors(event.target)) {
	let defaultTarget: PaintElement | undefined

	for (let node of path) {
		if (event.type === 'click' && !defaultTarget && node.$handleDefaultClick) {
			defaultTarget = node
		}
		
		event.$setCurrentTarget(node)

		let receiver: PaintElement<any> = node
		receiver.fire(event.type, event)

		if (!event.bubbles || event.propagationStopped) {
			break
		}
	}

	if (!event.defaultPrevented) {
		defaultTarget?.$handleDefaultClick?.(event)
	}
}
