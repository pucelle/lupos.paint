/** Parent links used by paint tree queries, including detached subtrees. */
interface TreeItem {
	readonly parent: TreeItem | null
}


/** Find the root of a connected or detached subtree. */
export function getRoot(item: TreeItem): TreeItem {
	while (item.parent) {
		item = item.parent
	}

	return item
}


/** Include the starting item in the ancestor search. */
export function contains(ancestor: TreeItem, item: TreeItem | null): boolean {
	while (item) {
		if (item === ancestor) {
			return true
		}

		item = item.parent
	}

	return false
}


/** Sort in place by preorder, keeping independent trees in first-seen order. */
export function sortTreeOrder<T extends TreeItem>(items: T[], compare: (a: T, b: T) => number): T[] {
	if (items.length < 2) {
		return items
	}

	let groups = new Map<TreeItem, T[]>()

	for (let item of items) {
		let root = getRoot(item)
		let group = groups.get(root)

		if (group) {
			group.push(item)
		}
		else {
			groups.set(root, [item])
		}
	}

	let index = 0

	for (let group of groups.values()) {
		for (let item of group.sort(compare)) {
			items[index++] = item
		}
	}

	return items
}


/** Count parent links from the root. A root has depth 0 and its direct children have depth 1. */
export function getDepth(item: TreeItem): number {
	let depth = 0

	while (item.parent) {
		item = item.parent
		depth++
	}

	return depth
}


/**
 * Return unique items at exactly the requested depth in tree order.
 * Depth counts parent links to each tree's root, regardless of which items were supplied.
 * Roots have depth 0, their children depth 1, and their grandchildren depth 2.
 */
export function filterByDepth<T extends TreeItem>(items: readonly T[], depth: number, compare: (a: T, b: T) => number): T[] {
	let matches = new Set<T>()

	for (let item of items) {
		if (getDepth(item) === depth) {
			matches.add(item)
		}
	}

	return sortTreeOrder([...matches], compare)
}
