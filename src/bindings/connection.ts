import {Part, PartCallbackParameterMask, PartPositionType} from 'lupos'
import type {PaintElement} from '../core/nodes/element'


/** Keep event listeners active through the final leave event. */
const LISTENERS = new WeakMap<PaintElement, Set<Part>>()

/** Retain declarative bindings across the element's connection-scoped listener cleanup. */
const BINDINGS = new WeakMap<PaintElement, Set<Part>>()


/** Register a part before its element joins a scene. */
export function registerPaintConnection(element: PaintElement, part: Part, listener = false) {
	let registry = listener ? LISTENERS : BINDINGS
	let bindings = registry.get(element)
	if (!bindings) {
		registry.set(element, bindings = new Set())
	}

	bindings.add(part)

	if (element.connected && !element.$disconnecting) {
		part.afterConnectCallback(PartCallbackParameterMask.FromOwnStateChange)
	}
}


/** Forget a discarded template even when its former element is retained. */
export function unregisterPaintConnection(element: PaintElement, part: Part) {
	BINDINGS.get(element)?.delete(part)
	LISTENERS.get(element)?.delete(part)
}


/** Enumerate connection parts with the same direct/descendant masks as HTML templates. */
export function* paintParts(
	element: PaintElement, position = PartPositionType.DirectChildNode
): IterableIterator<[Part, PartPositionType]> {
	let bindings = BINDINGS.get(element)
	if (bindings) {
		for (let part of bindings) {
			yield [part, position]
		}
	}

	if (element.isGroup()) {
		for (let child of element.children) {
			yield* paintParts(child, PartPositionType.Normal)
		}
	}
}


/** Physical teardown is always synchronous, even for an interrupted leave. */
export function disconnectPaintBindings(element: PaintElement) {
	for (let part of BINDINGS.get(element) ?? []) {
		part.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
	}
	for (let part of LISTENERS.get(element) ?? []) {
		part.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
	}
}


/** Install listeners before an effect or connection hook can fire. */
export function connectPaintBindings(element: PaintElement, direct: boolean) {
	let param = direct ? PartCallbackParameterMask.AsDirectNode : 0
	for (let part of LISTENERS.get(element) ?? []) {
		part.afterConnectCallback(param)
	}
	for (let part of BINDINGS.get(element) ?? []) {
		part.afterConnectCallback(param)
	}
}
