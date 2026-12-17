import './setup'
import {describe, expect, test} from 'vitest'
import {allocateFlex, FlexAllocationItem} from '../../out/components/layouts/helpers/flex-allocator.js'


/** Unrestricted flexible slot. */
function slot(basis: number, overrides: Partial<FlexAllocationItem> = {}): FlexAllocationItem {
	return {basis, min: 0, max: Infinity, grow: 1, shrink: 1, ...overrides}
}


describe('Flex allocation', () => {
	test('growth uses factors and shrinkage uses the original bases', () => {
		let items = [slot(100, {grow: 0}), slot(100), slot(100, {grow: 3})]
		expect(allocateFlex(600, items).sizes).toEqual([100, 175, 325])
		expect(allocateFlex(300, [slot(100), slot(300)]).sizes).toEqual([75, 225])
		expect(allocateFlex(5, [slot(0), slot(0)]).sizes).toEqual([2.5, 2.5])
	})

	test('clamped slots stay frozen through multiple rounds', () => {
		let items = [slot(100, {max: 120}), slot(100, {max: 180}), slot(100)]
		expect(allocateFlex(600, items)).toEqual({sizes: [120, 180, 300], remaining: 0})
		items = [slot(100, {min: 90}), slot(100, {min: 65}), slot(100)]
		expect(allocateFlex(180, items)).toEqual({sizes: [90, 65, 25], remaining: 0})
		expect(allocateFlex(120, items)).toEqual({sizes: [90, 65, 0], remaining: -35})
	})

	test('preserve free space, unavoidable overflow and zero weights', () => {
		expect(allocateFlex(12, [])).toEqual({sizes: [], remaining: 12})
		let items = [slot(10, {grow: 0, shrink: 0}), slot(0, {grow: 0})]
		expect(allocateFlex(12, items).remaining).toBe(2)
		expect(allocateFlex(4, items).remaining).toBe(-6)
		expect(allocateFlex(0, [slot(10), slot(5)]).sizes).toEqual([0, 0])
	})
})
