import {PaintDirty} from '../core/dirty'
import {disconnectParts, getTemplatePartParameter, DIRECT_PART_CHANGE, UpdateQueue} from 'lupos'
import {paintParts} from '../bindings/connection'
import type {PaintNode} from '../core/nodes/node'


/** A stale completion must never remove a node restored by a cached branch. */
const LEAVING = new WeakMap<PaintNode, Promise<void>>()


/** Exclude leaving siblings from subsequent reconciliation while they still occupy their layout positions. */
export function isLeaving(node: PaintNode) {
	return LEAVING.has(node)
}


/** Reactivate the same instance, including its original binding objects. */
export function resumePaintNode(node: PaintNode) {
	if (LEAVING.delete(node) && node.connected && node.isElement()) {
		node.invalidate(PaintDirty.Interaction)
		
		for (let [part, position] of paintParts(node)) {
			part.afterConnectCallback(getTemplatePartParameter(DIRECT_PART_CHANGE, position))
		}
	}
}


/** Physical disconnection invalidates outstanding ownership, including a move across scenes. */
export function forgetPaintRemoval(node: PaintNode) {
	LEAVING.delete(node)
}


/** Wait only for asynchronous parts. Without a leave the original mutation stays synchronous. */
export function removePaintNode(node: PaintNode): Promise<void> | void {
	let parent = node.parent
	let scene = node.scene
	let pending = LEAVING.get(node)
	if (pending) {
		return pending
	}

	if (scene && node.isElement() && scene.transitions.enabled) {
		let wait = disconnectParts(paintParts(node), DIRECT_PART_CHANGE)
		if (wait) {
			let finish = () => {
				if (LEAVING.get(node) === pending) {
					LEAVING.delete(node)
					if (node.parent === parent && node.scene === scene) {
						node.remove()
					}
				}
			}

			pending = wait.finally(finish)
			LEAVING.set(node, pending)
			node.invalidate(PaintDirty.Interaction)
			scene.transitions.$waitForRemoval(pending)
			return pending
		}
	}

	if (node.parent === parent) {
		node.remove()
	}
}


/** Collect only physical roots that still have a pending transition. */
export function pendingRemoval(nodes: readonly PaintNode[]) {
	let waits: Promise<void>[] | undefined
	for (let node of nodes) {
		let pending = LEAVING.get(node)
		if (pending) {
			(waits ??= []).push(pending)
		}
	}
	return waits && Promise.all(waits)
}


/** A logical fragment can release its template just before its outer slot commits the physical edit. */
export function disposeAfterRemoval(nodes: readonly PaintNode[], dispose: () => void) {
	if (!nodes.some(node => node.connected)) {
		dispose()
		return
	}

	UpdateQueue.whenComplete(() => {
		let wait = pendingRemoval(nodes)
		if (wait) {
			wait.then(dispose, dispose)
		}
		else {
			dispose()
		}
	})
}
