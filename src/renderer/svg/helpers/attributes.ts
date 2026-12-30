import type {Matrix} from 'ff-kit'


/** Use the target document so detached SVGs and iframes work without a global DOM. */
export function createSVG<K extends keyof SVGElementTagNameMap>(
	parent: Element,
	name: K
): SVGElementTagNameMap[K] {
	return parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg', name)
}


/** Avoid generating mutations for unchanged serialized attributes. */
export function setAttribute(el: Element, name: string, value: string | number | null, changed = false) {
	// Recheck equal serializations to repair external edits on the next synchronization.
	if (changed && value !== null) {
		el.setAttribute(name, String(value))
		return
	}

	let previous = el.getAttribute(name)
	if (value === null) {
		if (previous !== null) {
			el.removeAttribute(name)
		}
	}
	else if (previous !== String(value)) {
		el.setAttribute(name, String(value))
	}
}


/** Geometry last submitted by one retained view. */
export interface SVGGeometryAttributes {

	/** Borrow the committed matrix instead of retaining a second serialized string. */
	transform?: Readonly<Matrix>

	/** Only simple lines retain their short path data. */
	d?: string
}


/** Trim a retained list of text spans or gradient stops. */
export function trimChildren(el: Element, count: number) {
	while (el.childElementCount > count) {
		el.lastElementChild!.remove()
	}
}
