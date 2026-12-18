import './setup'
import {describe, expect, test} from 'vitest'
import {CacheBlock, CompiledTemplateResult, SlotContentType} from 'lupos'
import {
	isPaintCompiledTemplateResult, PaintCacheBlock, PaintCompiledTemplateResult, PaintGroup, PaintPartDelegator,
	PaintTemplateMaker, PaintTemplateResult, PaintTemplateSlot, Rect,
} from 'lupos.paint'


describe('Paint host for shared templates', () => {
	test('retains Paint identity, inputs and compatibility names', () => {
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
		expect(PaintTemplateResult).toBe(PaintCompiledTemplateResult)
		expect(new PaintTemplateSlot(null, null, SlotContentType.Node).knownContentType).toBe(SlotContentType.Node)
		expect(template.canUpdateBy(result)).toBe(true)
		expect(template.canUpdateBy(new PaintTemplateResult(maker, [], {}))).toBe(false)
		expect(template.getFirstNode()).toBe(rect)
		expect(rect.width).toBe(15)
	})

	test('a cached branch reattaches its roots and releases each receiver once', () => {
		let group = new PaintGroup()
		let released: unknown[] = []
		let maker = new PaintTemplateMaker(context => ({
			roots: [new Rect()],
			parts: [{dispose() { released.push(context) }}],
		}))
		let slot = new PaintTemplateSlot(group)
		let block: PaintCacheBlock = new PaintCacheBlock(slot)
		expect(PaintCacheBlock).toBe(CacheBlock)
		let first = new PaintTemplateResult(maker, [], 'a')
		block.update(first)
		let rect = group.childNodes[0]
		block.update(null)
		expect(group.childNodes).toHaveLength(0)
		block.update(first)
		expect(group.childNodes[0]).toBe(rect)
		block.update(new PaintTemplateResult(maker, [], 'b'))
		expect(group.childNodes[0]).not.toBe(rect)
		expect(released).toEqual(['a'])
		slot.dispose()
		block.dispose()
		expect(released).toEqual(['a', 'b'])
	})

	test('delegates zero-argument updates and HTML part callbacks in lifetime order', () => {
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
		expect(events).toEqual(['update', 'connect', 'update', 'disconnect', 'dispose'])
	})
})
