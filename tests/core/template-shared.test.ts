import './setup'
import {describe, expect, test, vi} from 'vitest'
import {CacheBlock, CompiledTemplateResult, DIRECT_PART_CHANGE, PartPositionType, SlotContentType} from 'lupos'
import {
	isPaintCompiledTemplateResult, PaintCacheBlock, PaintCompiledTemplateResult, PaintForBlock, PaintGroup, PaintPartDelegator,
	PaintTemplateMaker, PaintTemplateSlot, Rect,
} from 'lupos.paint'


describe('Paint host for shared templates', () => {
	test('a slot can reconnect after a part fails during attachment', () => {
		let slot = new PaintTemplateSlot()
		let part = {
			afterConnectCallback: vi.fn().mockImplementationOnce(() => { throw new Error('attachment') }),
			beforeDisconnectCallback: vi.fn(),
			dispose: vi.fn(),
		}
		let maker = new PaintTemplateMaker(() => ({
			roots: [new Rect()],
			parts: [part, PartPositionType.DirectChildNode],
		}))
		slot.update(new PaintCompiledTemplateResult(maker, [], null))
		expect(() => slot.afterConnectCallback(0)).toThrow('attachment')
		slot.afterConnectCallback(0)
		expect(part.afterConnectCallback).toHaveBeenCalledTimes(2)
		slot.clear()
	})

	test('slot connects positioned parts once and disconnects the active branch', () => {
		let slot = new PaintTemplateSlot()
		let part = {afterConnectCallback: vi.fn(), beforeDisconnectCallback: vi.fn(), dispose: vi.fn()}
		let cleanup = {dispose: vi.fn()}
		let maker = new PaintTemplateMaker(() => ({
			roots: [new Rect()],
			parts: [part, PartPositionType.DirectChildNode, cleanup, null],
		}))
		let result = new PaintCompiledTemplateResult(maker, [], null)
		slot.afterConnectCallback(0)
		slot.update(result)
		slot.update(result)
		expect(part.afterConnectCallback).toHaveBeenCalledExactlyOnceWith(DIRECT_PART_CHANGE)
		slot.beforeDisconnectCallback(0)
		slot.afterConnectCallback(0)
		expect(part.beforeDisconnectCallback).toHaveBeenCalledOnce()
		expect(part.afterConnectCallback).toHaveBeenCalledTimes(2)
		slot.clear()
		expect(part.dispose).toHaveBeenCalledOnce()
		expect(cleanup.dispose).toHaveBeenCalledOnce()
	})

	test('reuse raw component children and repair removed or borrowed nodes', () => {
		for (let hint of [null, SlotContentType.Node]) {
			let group = new PaintGroup()
			let other = new PaintGroup()
			let slot = new PaintTemplateSlot(group, null, hint)
			let rect = new Rect()
			slot.update(rect)
			let replace = vi.spyOn(slot.range, 'replace')
			slot.update(rect)
			expect(replace).not.toHaveBeenCalled()
			rect.remove()
			slot.update(rect)
			expect(rect.parent).toBe(group)
			other.append(rect)
			slot.update(rect)
			expect(group.children).toEqual([rect])
			expect(other.children).toHaveLength(0)
			group.append(new Rect())
			slot.update(rect)
			expect(group.children).toEqual([rect])
		}
	})

	test('updates a retained template child and reclaims it if an update moves it', () => {
		let group = new PaintGroup()
		let other = new PaintGroup()
		let slot = new PaintTemplateSlot(group)
		let rect = new Rect()
		let maker = new PaintTemplateMaker(() => ({
			roots: [rect],
			update(values) {
				rect.width = values[0] as number
				if (values[1]) {
					other.append(rect)
				}
			},
		}))

		slot.update(new PaintCompiledTemplateResult(maker, [10], null))
		let replace = vi.spyOn(slot.range, 'replace')
		slot.update(new PaintCompiledTemplateResult(maker, [20], null))
		expect(rect.width).toBe(20)
		expect(replace).not.toHaveBeenCalled()

		slot.update(new PaintCompiledTemplateResult(maker, [30, true], null))
		expect(group.children).toEqual([rect])
		expect(other.children).toHaveLength(0)
		slot.dispose()
	})

	test('resolves the first physical root as a marker gains and loses content', () => {
		let rect = new Rect()
		let block = new PaintForBlock(null)
		let loop = new PaintTemplateMaker(() => ({roots: [block.marker]})).make(null)
		expect(loop.getFirstNode()).toBe(block.marker)
		block.range.replace([rect])
		expect(loop.getFirstNode()).toBe(rect)
		block.range.remove()
		expect(loop.getFirstNode()).toBe(block.marker)
		block.dispose()
	})

	test('expands nested markers before insertion and follows changes after insertion', () => {
		let group = new PaintGroup()
		let inner = new PaintForBlock(null)
		let outer = new PaintForBlock(null)
		let first = new Rect()
		let last = new Rect()
		let tail = new Rect()
		let template = new PaintTemplateMaker(() => ({roots: [outer.marker, tail]})).make(null)

		outer.range.replace([inner.marker])
		expect(template.getFirstNode()).toBe(inner.marker)
		expect(inner.range.firstNode).toBeNull()
		inner.range.replace([first, last])
		expect(template.getFirstNode()).toBe(first)
		expect(outer.range.firstNode).toBe(first)
		expect(outer.range.lastNode).toBe(inner.marker)
		expect(first.parent).toBeNull()

		template.insertNodesBefore(group, null)
		expect(group.childNodes).toEqual([first, last, inner.marker, outer.marker, tail])
		inner.range.remove()
		expect(group.childNodes).toEqual([inner.marker, outer.marker, tail])
		expect(outer.range.firstNode).toBe(inner.marker)
		outer.range.remove()
		expect(template.getFirstNode()).toBe(outer.marker)
		expect(outer.range.lastNode).toBeNull()
		expect(group.childNodes).toEqual([outer.marker, tail])
	})

	test('whole-group boundaries follow live children including empty markers', () => {
		let group = new PaintGroup()
		let slot = new PaintTemplateSlot(group)
		let block = new PaintForBlock(null)
		let rect = new Rect()

		expect(slot.range.firstNode).toBeNull()
		expect(slot.range.lastNode).toBeNull()
		group.append(block.marker)
		expect(slot.range.firstNode).toBe(block.marker)
		block.range.replace([rect])
		expect(slot.range.firstNode).toBe(rect)
		expect(slot.range.lastNode).toBe(block.marker)
		expect([...slot.range.walkNodes()]).toEqual([rect, block.marker])
	})

	test('moves and recycles only the roots owned by a marker', () => {
		let origin = new PaintGroup()
		let target = new PaintGroup()
		let block = new PaintForBlock(null)
		let first = new Rect()
		let last = new Rect()
		let other = new Rect()
		let template = new PaintTemplateMaker(() => ({roots: [block.marker]})).make(null)

		template.insertNodesBefore(origin, null)
		block.range.replace([first, last])
		origin.insertBefore(other, last)
		template.moveNodesBefore(target, null)
		expect(origin.childNodes).toEqual([other])
		expect(target.childNodes).toEqual([first, last, block.marker])

		block.range.replace([last])
		template.recycleNodes()
		expect(target.childNodes).toEqual([])
		template.insertNodesBefore(origin, other)
		expect(origin.childNodes).toEqual([last, block.marker, other])
	})

	test('moving an enclosing template preserves a pending removal in the original group', async () => {
		let origin = new PaintGroup()
		let target = new PaintGroup()
		let block = new PaintForBlock(null)
		let head = new Rect()
		let leaving = new Rect()
		let retained = new Rect()
		let wait = Promise.withResolvers<void>()
		let part = {
			afterConnectCallback: vi.fn(),
			beforeDisconnectCallback: () => wait.promise,
			dispose: vi.fn(),
		}
		let row = new PaintTemplateMaker(() => ({
			roots: [leaving],
			parts: [part, PartPositionType.DirectChildNode],
		})).make(null)
		let template = new PaintTemplateMaker(() => ({roots: [head, block.marker]})).make(null)

		block.range.replace([leaving, retained])
		template.insertNodesBefore(origin, null)
		row.afterConnectCallback(DIRECT_PART_CHANGE)
		let pending = row.leave()
		block.range.replace([retained])
		template.moveNodesBefore(target, null)
		expect(origin.childNodes).toEqual([leaving])
		expect(target.childNodes).toEqual([head, retained, block.marker])

		wait.resolve()
		await pending
		expect(origin.childNodes).toEqual([])
		row.dispose()
	})

	test('retains Paint template identity and inputs', () => {
		let rect = new Rect()
		let owner = {}
		let maker = new PaintTemplateMaker(() => ({
			roots: [rect],
			update(values) {
				rect.width = values[0] as number
			},
		}))
		let result = new PaintCompiledTemplateResult(maker, [15], owner)
		let template = maker.make(owner)
		template.update(result.values)

		expect(PaintCompiledTemplateResult).toBe(CompiledTemplateResult)
		expect(isPaintCompiledTemplateResult(result)).toBe(true)
		expect(isPaintCompiledTemplateResult(new CompiledTemplateResult({}, [], owner))).toBe(false)
		expect(new PaintTemplateSlot(null, null, SlotContentType.Node).knownContentType).toBe(SlotContentType.Node)
		expect(template.canUpdateBy(result)).toBe(true)
		expect(template.canUpdateBy(new PaintCompiledTemplateResult(maker, [], {}))).toBe(false)
		expect(template.getFirstNode()).toBe(rect)
		expect(rect.width).toBe(15)
	})

	test('a cached branch reattaches its roots and releases each receiver once', () => {
		let group = new PaintGroup()
		let released: unknown[] = []
		let maker = new PaintTemplateMaker(context => ({
			roots: [new Rect()],
			parts: [{dispose() { released.push(context) }}, null],
		}))
		let slot = new PaintTemplateSlot(group)
		let block: PaintCacheBlock = new PaintCacheBlock(slot)
		expect(PaintCacheBlock).toBe(CacheBlock)
		let first = new PaintCompiledTemplateResult(maker, [], 'a')
		block.update(first)
		let rect = group.childNodes[0]
		block.update(null)
		expect(group.childNodes).toHaveLength(0)
		block.update(first)
		expect(group.childNodes[0]).toBe(rect)
		block.update(new PaintCompiledTemplateResult(maker, [], 'b'))
		expect(group.childNodes[0]).not.toBe(rect)
		expect(released).toEqual(['a'])
		slot.dispose()
		block.dispose()
		expect(released).toEqual(['a', 'b'])
	})

	test('accepts an update-only binding without connection hooks', () => {
		let update = vi.fn()

		/** A value binding needs no physical connection. */
		class ValueBinding {
			update = update
		}

		let part = new PaintPartDelegator(ValueBinding, new Rect(), null)
		part.update(true, 12)
		part.afterConnectCallback(0)
		part.beforeDisconnectCallback(0)
		part.afterConnectCallback(0)
		part.dispose()
		expect(update).toHaveBeenCalledExactlyOnceWith(12)
	})

	test('releases a failed first update and disposes each binding once', () => {
		let events: string[] = []

		/** Exercise both a failed acquisition and a cached release. */
		class Binding {
			update(fail: boolean) {
				if (fail) {
					throw new Error('failed update')
				}
			}

			afterConnectCallback() {
				events.push('connect')
			}

			beforeDisconnectCallback() {
				events.push('disconnect')
			}

			dispose() {
				events.push('dispose')
			}
		}

		let part = new PaintPartDelegator(Binding, new Rect(), null)
		part.afterConnectCallback(0)
		expect(() => part.update(true, true)).toThrow('failed update')
		part.update(true, false)
		part.beforeDisconnectCallback(0)
		part.update(false)
		part.dispose()
		expect(events).toEqual(['dispose', 'connect', 'disconnect', 'dispose'])
	})

	test('delegates zero-argument updates and disposes directly when disabled', () => {
		let events: string[] = []
		class Binding {
			update() {
				events.push('update')
			}

			afterConnectCallback() {
				events.push('connect')
			}

			beforeDisconnectCallback() {
				events.push('disconnect')
			}

			dispose() {
				events.push('dispose')
			}
		}

		let part = new PaintPartDelegator(Binding, new Rect(), null)
		part.afterConnectCallback(0)
		part.update(true)
		part.update(true)
		part.update(false)
		part.dispose()
		expect(events).toEqual(['update', 'connect', 'update', 'dispose'])
	})
})

test('moving a whole slot retains the marker without capturing its current rows', () => {
	let origin = new PaintGroup()
	let target = new PaintGroup()
	let slot = new PaintTemplateSlot(origin)
	let block = new PaintForBlock(null)
	let first = new Rect()
	let next = new Rect()

	origin.append(block.marker)
	block.range.replace([first])
	slot.range.moveTo(target)
	expect([...slot.range.walkNodes()]).toEqual([first, block.marker])

	block.range.replace([next])
	expect(slot.range.firstNode).toBe(next)
	slot.range.moveTo(origin)
	expect(origin.childNodes).toEqual([next, block.marker])
	expect(first.parent).toBeNull()
})
