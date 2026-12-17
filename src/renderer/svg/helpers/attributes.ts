/** Use the target document so detached SVGs and iframes work without a global DOM. */
export function createSVG<K extends keyof SVGElementTagNameMap>(parent: Element, name: K) {
	return parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg', name)
}


/** Avoid generating mutations for unchanged serialized attributes. */
export function setAttribute(el: Element, name: string, value: string | number | null) {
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


/** Trim a retained list of text spans or gradient stops. */
export function trimChildren(el: Element, count: number) {
	while (el.childElementCount > count) {
		el.lastElementChild!.remove()
	}
}
