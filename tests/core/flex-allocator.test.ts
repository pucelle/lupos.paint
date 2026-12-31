import './setup'
import {describe, expect, test} from 'vitest'
import {allocateFlex, FlexAllocationItem} from '../../out/components/layouts/helpers/flex-allocator.js'


/** Unrestricted flexible slot. */
function slot(basis: number, overrides: Partial<FlexAllocationItem> = {}): FlexAllocationItem {
	return {main: 0, basis, min: 0, max: Infinity, grow: 1, shrink: 1, ...overrides}
}


/** Returns the assigned sizes in child order. */
function sizes(available: number | null, items: FlexAllocationItem[]): number[] {
	allocateFlex(available, items)
	return items.map(item => item.main)
}


describe('Flex allocation', () => {
	test('automatic and exact allocations reset previously distributed sizes', () => {
		let items = [slot(5, {min: 10}), slot(50, {max: 20})]
		expect(sizes(40, items)).toEqual([20, 20])
		expect(sizes(null, items)).toEqual([10, 20])
		expect(sizes(30, items)).toEqual([10, 20])
	})

	test('growth uses factors and shrinkage uses the original bases', () => {
		let items = [slot(100, {grow: 0}), slot(100), slot(100, {grow: 3})]
		expect(sizes(600, items)).toEqual([100, 175, 325])
		expect(sizes(300, [slot(100), slot(300)])).toEqual([75, 225])
		expect(sizes(5, [slot(0), slot(0)])).toEqual([2.5, 2.5])
	})

	test('clamped slots stay frozen through multiple rounds', () => {
		let items = [slot(100, {max: 120}), slot(100, {max: 180}), slot(100)]
		expect(sizes(600, items)).toEqual([120, 180, 300])
		items = [slot(100, {min: 90}), slot(100, {min: 65}), slot(100)]
		expect(sizes(180, items)).toEqual([90, 65, 25])
		expect(sizes(120, items)).toEqual([90, 65, 0])
	})

	test('preserve free space, unavoidable overflow and zero weights', () => {
		expect(sizes(12, [])).toEqual([])
		let items = [slot(10, {grow: 0, shrink: 0}), slot(0, {grow: 0})]
		expect(sizes(12, items)).toEqual([10, 0])
		expect(sizes(4, items)).toEqual([10, 0])
		expect(sizes(0, [slot(10), slot(5)])).toEqual([0, 0])
	})
})
