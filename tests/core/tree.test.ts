import {describe, expect, test} from 'vitest'
import {TreeUtils} from 'lupos.paint'


describe('Tree selection', () => {
	let a = {parent: null, order: 0}
	let b = {parent: a, order: 1}
	let c = {parent: b, order: 2}
	let d = {parent: a, order: 3}
	let other = {parent: null, order: 4}

	/** Within-tree preorder supplied by the caller. */
	function compare(x: {order: number}, y: {order: number}) {
		return x.order - y.order
	}

	test('sorts interleaved roots in place and retains duplicates', () => {
		let items = [d, other, c, b, b]
		expect(TreeUtils.sortTreeOrder(items, compare)).toBe(items)
		expect(items).toEqual([b, b, c, d, other])
		expect(TreeUtils.getRoot(c)).toBe(a)
		expect(TreeUtils.getDepth(c)).toBe(2)
		expect(TreeUtils.contains(a, c)).toBe(true)
		expect(TreeUtils.contains(a, null)).toBe(false)
	})

	test('filters by absolute depth across independent trees without mutating the input', () => {
		let items = [c, d, b, other, b, a]
		expect(TreeUtils.filterByDepth(items, 0, compare)).toEqual([other, a])
		expect(TreeUtils.filterByDepth(items, 1, compare)).toEqual([b, d])
		expect(TreeUtils.filterByDepth([c], 2, compare)).toEqual([c])
		expect(TreeUtils.filterByDepth([c], 0, compare)).toEqual([])
		expect(TreeUtils.filterByDepth(items, 3, compare)).toEqual([])
		expect(TreeUtils.filterByDepth([], 0, compare)).toEqual([])
		expect(items).toEqual([c, d, b, other, b, a])
	})
})
