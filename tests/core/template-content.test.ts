import './setup'
import {describe, expect, test, vi} from 'vitest'
import {PaintComment, PaintComponent, PaintRenderResult, PaintGroup, PaintScene, PaintTemplateMaker, PaintCompiledTemplateResult, PaintTemplateSlot, Rect, Row, Text, paint} from 'lupos.paint'


/** Independent dynamic ranges with a fixed first and last child. */
class Ranges extends PaintComponent {

	/** Variable-length intermediate and trailing fragments. */
	left: PaintRenderResult = null
	right: PaintRenderResult = null

	protected override render() {
		return paint`
			<Row .gap=${3}>
				<Rect .width=${10} .height=${10} />
				${this.left}${this.right}
				<Rect .width=${20} .height=${10} />
			</Row>
		`
	}
}


/** Nested literals, mixed text and dynamic roots. */
class Fragments extends PaintComponent {

	/** Reuse the same branch until it is explicitly removed. */
	show = true

	/** Dynamic label used in several positions. */
	name = 'A'

	protected override render() {
		return paint`
			${this.show ? paint`
				<Text>Hi &amp; ${this.name}</Text>
				<Rect .width=${12} .height=${3} />
			` : null}
			<Text .text="tail-${this.name}" />
			${[this.name, false, null, [42]]}
		`
	}
}


describe('Paint content ranges', () => {
	test('keeps retained content inactive until the slot reconnects', () => {
		let slot = new PaintTemplateSlot()
		expect(slot.connected).toBe(false)
		slot.afterConnectCallback(0)
		expect(slot.connected).toBe(true)
		slot.update('A')
		slot.beforeDisconnectCallback(0)
		expect(slot.connected).toBe(false)
		expect(slot.hasContent()).toBe(true)
	})

	test('distinguishes empty lists from scalar content', () => {
		let slot = new PaintTemplateSlot()
		expect(slot.hasContent()).toBe(false)
		slot.update(0)
		expect(slot.hasContent()).toBe(true)
		slot.update([])
		expect(slot.hasContent()).toBe(false)
	})

	test('adjacent slots preserve raw identity, layout gaps and the other slot when cleared', async () => {
		let scene = new PaintScene()
		let view = new Ranges()
		scene.mount(view)
		await scene.untilRendered()

		let row = view.children[0] as Row
		let [start, end] = row.children
		expect(row.layoutBox?.width).toBe(33)
		expect(row.childNodes.filter(child => child.isComment())).toHaveLength(2)

		let a = new Rect(4, 2)
		let b = new Rect(5, 2)
		let c = new Rect(6, 2)
		view.left = [a, b]
		view.right = c
		await scene.untilRendered()
		expect(row.children).toEqual([start, a, b, c, end])
		expect(row.layoutBox?.width).toBe(57)

		let detach = vi.spyOn(a, '$detach')
		view.left = [b, a]
		await scene.untilRendered()
		expect(row.children).toEqual([start, b, a, c, end])
		expect(detach).not.toHaveBeenCalled()

		view.left = undefined
		await scene.untilRendered()
		expect(row.children).toEqual([start, c, end])
		expect(c.attached).toBe(true)
		expect(a.attached).toBe(false)
		scene.dispose()
	})

	test('updates nested multi-root templates and retains independent text fragments', async () => {
		let scene = new PaintScene()
		let view = new Fragments()
		scene.mount(view)
		await scene.untilRendered()

		let [first, bar, tail, name, number] = view.children as readonly [Text, Rect, Text, Text, Text]
		expect(first.text).toBe('Hi & A')
		expect(tail.text).toBe('tail-A')
		expect(number.text).toBe('42')
		view.name = '<Rect />'
		await scene.untilRendered()
		expect(first.text).toBe('Hi & <Rect />')
		expect(tail.text).toBe('tail-<Rect />')
		expect(name.text).toBe('<Rect />')
		expect(view.children[1]).toBe(bar)

		view.show = false
		await scene.untilRendered()
		expect(view.children).toEqual([tail, name, number])
		expect(first.attached).toBe(false)
		view.show = true
		await scene.untilRendered()
		expect(view.children[0]).not.toBe(first)
		expect(view.children[2]).toBe(tail)
		scene.dispose()
	})

	test('a change of context replaces only the owned range and disposes the old instance', () => {
		let group = new PaintGroup()
		let anchor = new PaintComment()
		let sibling = new Rect()
		group.append(anchor, sibling)
		let slot = new PaintTemplateSlot(group, anchor)
		let dispose = vi.fn()
		let maker = new PaintTemplateMaker(() => ({roots: [new Text(), new Rect()], parts: [{dispose}, null]}))
		let context = {}
		slot.update(new PaintCompiledTemplateResult(maker, [], context))
		let first = group.firstChild
		slot.update(new PaintCompiledTemplateResult(maker, [], context))
		expect(group.firstChild).toBe(first)
		expect(dispose).not.toHaveBeenCalled()
		slot.update(new PaintCompiledTemplateResult(maker, [], {}))
		expect(group.firstChild).not.toBe(first)
		expect(dispose).toHaveBeenCalledTimes(1)
		slot.clear()
		expect(dispose).toHaveBeenCalledTimes(2)
		expect(group.childNodes).toEqual([anchor, sibling])
	})

	test('a moved range retains its own boundaries even at the end of a new parent', () => {
		let origin = new PaintGroup()
		let target = new PaintGroup()
		let anchor = new PaintComment()
		let sibling = new Rect()
		let first = new Rect()
		let last = new Text()
		origin.append(anchor)
		target.append(sibling)
		let slot = new PaintTemplateSlot(origin, anchor)
		slot.update([first, last])
		expect(slot.range.firstNode).toBe(first)
		expect(slot.range.lastNode).toBe(last)
		slot.range.moveTo(target)
		expect(origin.childNodes).toEqual([anchor])
		expect(target.children).toEqual([sibling, first, last])
		slot.update([last])
		expect([...slot.range.walkNodes()]).toEqual([last])
		slot.clear()
		expect(target.children).toEqual([sibling])
	})

	test('static class tags can reference a local declaration', async () => {
		/** Local constructors must stay in their declaration scope. */
		class Tile extends Rect {}

		/** No own output means the supplied content remains in the component. */
		class Container extends PaintComponent {}

		/** Retain direct children of a component with manual content. */
		class View extends PaintComponent {
			protected override render() {
				return paint`<Container><Tile .width=${3} />hello ${2}${3}</Container>`
			}
		}

		let scene = new PaintScene()
		let view = new View()
		scene.mount(view)
		await scene.untilRendered()
		let container = view.firstChild as Container
		expect(container.children[0]).toBeInstanceOf(Tile)
		expect((container.children[1] as Text).text).toBe('hello 23')
		scene.dispose()
	})
})
