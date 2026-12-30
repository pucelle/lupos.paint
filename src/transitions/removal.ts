import {WeakSetMap} from 'ff-kit'
import {PaintDirty} from '../core/dirty'
import type {PaintElement} from '../core/nodes/element'
import type {PaintNode} from '../core/nodes/node'
import type {Transition} from './transition'


/** Controllers that are playing, preparing, or holding a final leave frame. */
export const TRANSITIONS = new WeakSetMap<PaintElement, Transition>()


/** A stale completion must never remove a node restored by a cached branch. */
const LEAVING = new WeakMap<PaintNode, Promise<void>>()


/** Whether an effect is still running on the element, excluding retained leave frames. */
export function hasRunningTransition(element: PaintElement): boolean {
	let transitions = TRANSITIONS.get(element)
	if (transitions) {
		for (let transition of transitions) {
			if (transition.running) {
				return true
			}
		}
	}
	
	return false
}


/** Cancels effects on detach without changing the connection state of the owning parts. */
export function cancelTransitions(element: PaintElement) {
	let transitions = TRANSITIONS.get(element)
	if (transitions) {
		for (let transition of transitions) {
			transition.cancel()
		}
	}
}


/** Exclude leaving siblings from subsequent reconciliation while they still occupy their layout positions. */
export function isLeaving(node: PaintNode): boolean {
	return LEAVING.has(node)
}


/** Invalidates a pending removal when the node is reinserted or detached. */
export function forgetPaintRemoval(node: PaintNode): boolean {
	return LEAVING.delete(node)
}


/** Roots removed together share a wait. A reversed leave invalidates the old promise. */
export function deferRemoval(nodes: readonly PaintNode[], wait: Promise<void>) {
	let scene = nodes[0]?.scene

	let finish = () => {
		for (let node of nodes) {
			if (LEAVING.get(node) === wait) {
				LEAVING.delete(node)
				node.remove()
			}
		}
	}

	wait.then(finish, finish)

	for (let node of nodes) {
		LEAVING.set(node, wait)

		if (node.isElement()) {
			node.invalidate(PaintDirty.Interaction)
		}
	}

	scene?.transitions.$waitForRemoval(wait)
}
