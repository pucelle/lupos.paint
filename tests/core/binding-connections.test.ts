import './setup'
import {expect, test, vi} from 'vitest'
import {PartCallbackParameterMask, PartPositionType, UpdateQueue} from 'lupos'
import {draggable, LinearGradient, PaintComponent, PaintForBlock, PaintGroup, PaintProjectionSource, PaintPartDelegator, PaintRefBinding, PaintTemplateMaker, PaintCompiledTemplateResult, PaintTemplateSlot, PaintScene, Pattern, Rect, paint} from 'lupos.paint'


/** Creates a part that records connection order and the position flags used during removal. */
function makePart() {
	return {
		afterConnectCallback: vi.fn(),
		beforeDisconnectCallback: vi.fn(),
		dispose: vi.fn(),
	}
}


test('recycling waits for the existing leave before removing roots and disposing parts', async () => {
	let parent = new PaintGroup()
	let root = new Rect()
	let leave = Promise.withResolvers<void>()
	let part = makePart()
	part.beforeDisconnectCallback.mockReturnValueOnce(leave.promise)
	let template = new PaintTemplateMaker(() => ({
		roots: [root],
		parts: [part, PartPositionType.DirectChildNode],
	})).make(null)

	template.insertNodesBefore(parent, null)
	template.afterConnectCallback(0)
	let pending = template.recycleNodes()
	template.dispose()
	expect(root.parent).toBe(parent)
	expect(part.beforeDisconnectCallback).toHaveBeenCalledOnce()
	expect(part.dispose).not.toHaveBeenCalled()

	leave.resolve()
	await pending
	expect(root.parent).toBeNull()
	expect(part.dispose).toHaveBeenCalledOnce()
})


test('recycling detached content removes its roots and forwards a rejected leave', async () => {
	let parent = new PaintGroup()
	let root = new Rect()
	let part = makePart()
	part.beforeDisconnectCallback.mockRejectedValueOnce(new Error('leave failed'))
	let template = new PaintTemplateMaker(() => ({
		roots: [root],
		parts: [part, PartPositionType.DirectChildNode],
	})).make(null)

	template.insertNodesBefore(parent, null)
	template.afterConnectCallback(0)
	await expect(template.recycleNodes()).rejects.toThrow('leave failed')
	expect(root.parent).toBeNull()
	template.dispose()
})


test('a component serves as its own part and can mount manually after template disposal', () => {
	let scene = new PaintScene()
	let child = new PaintComponent()
	let dispose = vi.spyOn(child, 'dispose')
	let connected = vi.spyOn(child, 'onConnected')
	let template = new PaintTemplateMaker(() => ({
		roots: [child],
		parts: [child, PartPositionType.DirectChildNode],
	})).make(null)

	scene.root.appendChild(child)
	expect(connected).not.toHaveBeenCalled()
	expect(child.attached).toBe(true)
	expect(child.connected).toBe(false)
	template.afterConnectCallback(0)
	expect(child.connected).toBe(true)
	expect(connected).toHaveBeenCalledOnce()

	template.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
	expect(child.connected).toBe(false)
	expect(child.attached).toBe(true)
	child.remove()
	template.dispose()
	expect(dispose).toHaveBeenCalledOnce()
	scene.mount(child)
	expect(connected).toHaveBeenCalledTimes(2)
	scene.dispose()
})


test('template disposal calls a component override after the remaining parts disconnect', async () => {
	class Child extends PaintComponent {

		/** Records when the template releases this component. */
		override dispose = vi.fn()
	}

	let child = new Child()
	let part = makePart()
	let wait = Promise.withResolvers<void>()
	part.beforeDisconnectCallback.mockReturnValueOnce(wait.promise)
	let template = new PaintTemplateMaker(() => ({
		roots: [child],
		parts: [child, PartPositionType.DirectChildNode, part, PartPositionType.Normal],
	})).make(null)

	template.afterConnectCallback(0)
	let pending = template.leave()
	template.dispose()
	expect(child.connected).toBe(false)
	expect(child.dispose).not.toHaveBeenCalled()

	wait.resolve()
	await pending
	expect(child.dispose).toHaveBeenCalledOnce()
	expect(part.dispose).toHaveBeenCalledOnce()
})


/** Creates a template whose lifetime is determined entirely by its child part. */
function makeRootlessResult(part: ReturnType<typeof makePart>) {
	let maker = new PaintTemplateMaker(() => ({
		roots: [],
		parts: [part, PartPositionType.DirectChildNode],
	}))

	return new PaintCompiledTemplateResult(maker, [], null)
}


test('stops connecting named projections when the first disconnects the source', () => {
	let source = new PaintProjectionSource(new PaintGroup())
	let first = makePart()
	let second = makePart()
	first.afterConnectCallback.mockImplementationOnce(() => source.beforeDisconnectCallback(0))
	source.update([
		['header', makeRootlessResult(first)],
		['body', makeRootlessResult(second)],
	])

	source.afterConnectCallback(0)
	expect(first.beforeDisconnectCallback).toHaveBeenCalledOnce()
	expect(second.afterConnectCallback).not.toHaveBeenCalled()

	source.afterConnectCallback(0)
	expect(second.afterConnectCallback).toHaveBeenCalledOnce()
	source.beforeDisconnectCallback(0)
	source.dispose()
})


test('defers an awaited result when retained content interrupts reconnection', async () => {
	let slot = new PaintTemplateSlot()
	let first = makePart()
	let second = makePart()
	let wait = Promise.withResolvers<PaintCompiledTemplateResult>()
	first.afterConnectCallback.mockImplementationOnce(() => slot.beforeDisconnectCallback(0))
	slot.update(makeRootlessResult(first))
	slot.updateAwait(wait.promise)
	slot.afterConnectCallback(0)
	wait.resolve(makeRootlessResult(second))
	await wait.promise
	await UpdateQueue.untilComplete()
	expect(first.dispose).not.toHaveBeenCalled()
	expect(second.afterConnectCallback).not.toHaveBeenCalled()

	slot.afterConnectCallback(0)
	await UpdateQueue.untilComplete()
	expect(first.dispose).toHaveBeenCalledOnce()
	expect(second.afterConnectCallback).toHaveBeenCalledOnce()
	slot.dispose()
})


test('clearing an external template disconnects it without disposing its parts', () => {
	let slot = new PaintTemplateSlot()
	let part = makePart()
	let template = makeRootlessResult(part).maker.make(null)
	slot.afterConnectCallback(0)
	slot.updateExternalTemplate(template, [])
	slot.clear()
	expect(slot.hasContent()).toBe(false)
	expect(slot.connected).toBe(true)
	expect(part.beforeDisconnectCallback).toHaveBeenCalledOnce()
	expect(part.dispose).not.toHaveBeenCalled()
	template.dispose()
})


test('retained entries update their inputs without receiving another connection', () => {
	let slot = new PaintTemplateSlot()
	let result = makeRootlessResult(makePart())
	let template = result.maker.make(null)
	vi.spyOn(result.maker, 'make').mockReturnValueOnce(template)
	let connect = vi.spyOn(template, 'afterConnectCallback')
	let update = vi.spyOn(template, 'update')
	let items = [result, new Rect()]

	slot.afterConnectCallback(0)
	slot.update(items)
	slot.update(items)
	expect(update).toHaveBeenCalledTimes(2)
	expect(connect).toHaveBeenCalledOnce()

	slot.beforeDisconnectCallback(0)
	slot.afterConnectCallback(0)
	expect(connect).toHaveBeenCalledTimes(2)
	slot.dispose()
})


test('a template without roots waits for its parts when replaced', async () => {
	let slot = new PaintTemplateSlot()
	let part = makePart()
	let wait = Promise.withResolvers<void>()
	part.beforeDisconnectCallback.mockReturnValueOnce(wait.promise)

	slot.update(makeRootlessResult(part))
	slot.afterConnectCallback(0)
	slot.update(new Rect())
	expect(part.beforeDisconnectCallback).toHaveBeenCalledOnce()
	expect(part.dispose).not.toHaveBeenCalled()

	wait.resolve()
	await new Promise(resolve => setTimeout(resolve, 0))
	expect(part.dispose).toHaveBeenCalledOnce()
	slot.dispose()
})


test.each(['created', 'retained'])('stops connecting %s rows when the first disconnects the loop', mode => {
	let loop = new PaintForBlock<PaintCompiledTemplateResult>(null)
	let first = makePart()
	let second = makePart()
	loop.updateRenderFn(item => item)
	loop.updateData([makeRootlessResult(first), makeRootlessResult(second)])

	if (mode === 'retained') {
		loop.afterConnectCallback(0)
		loop.update()
		loop.beforeDisconnectCallback(0)
		first.beforeDisconnectCallback.mockClear()
		second.afterConnectCallback.mockClear()
	}

	first.afterConnectCallback.mockImplementationOnce(() => loop.beforeDisconnectCallback(0))
	loop.afterConnectCallback(0)
	loop.update()
	expect(first.beforeDisconnectCallback).toHaveBeenCalledOnce()
	expect(second.afterConnectCallback).not.toHaveBeenCalled()

	loop.afterConnectCallback(0)
	loop.update()
	expect(second.afterConnectCallback).toHaveBeenCalledOnce()
	loop.beforeDisconnectCallback(0)
	loop.dispose()
})


test('a loop can reclaim a rootless row while any child is still disconnecting', async () => {
	let loop = new PaintForBlock<number>(null)
	let first = Promise.withResolvers<void>()
	let last = Promise.withResolvers<void>()
	let parts = [makePart(), makePart()]
	parts[0].beforeDisconnectCallback.mockReturnValueOnce(first.promise)
	parts[1].beforeDisconnectCallback.mockReturnValueOnce(last.promise)
	let results = parts.map(makeRootlessResult)

	loop.updateRenderFn(() => results)
	loop.afterConnectCallback(0)
	loop.updateData([1])
	loop.update()
	loop.updateData([])
	loop.update()
	first.resolve()
	await new Promise(resolve => setTimeout(resolve, 0))
	expect(parts[0].dispose).not.toHaveBeenCalled()

	loop.updateData([1])
	loop.update()
	last.resolve()
	await new Promise(resolve => setTimeout(resolve, 0))
	for (let part of parts) {
		expect(part.afterConnectCallback).toHaveBeenCalledTimes(2)
		expect(part.dispose).not.toHaveBeenCalled()
	}

	loop.updateData([])
	loop.update()
	loop.dispose()
	for (let part of parts) {
		expect(part.dispose).toHaveBeenCalledOnce()
	}
})


test('a restored template ignores its earlier leave when it leaves again', async () => {
	let scene = new PaintScene()
	let slot = new PaintTemplateSlot(scene.root)
	let part = makePart()
	let first = Promise.withResolvers<void>()
	let second = Promise.withResolvers<void>()
	part.beforeDisconnectCallback
		.mockReturnValueOnce(first.promise)
		.mockReturnValueOnce(second.promise)
	let maker = new PaintTemplateMaker(() => ({
		roots: [new Rect()],
		parts: [part, PartPositionType.DirectChildNode],
	}))
	let result = new PaintCompiledTemplateResult(maker, [], null)

	slot.update(result)
	slot.afterConnectCallback(0)
	let root = scene.root.firstChild
	slot.clear()
	slot.update(result)
	expect(scene.root.firstChild).toBe(root)
	slot.clear()

	first.resolve()
	await new Promise(resolve => setTimeout(resolve, 0))
	expect(part.dispose).not.toHaveBeenCalled()
	expect(root!.attached).toBe(true)

	second.resolve()
	await scene.transitions.untilEnd()
	expect(part.dispose).toHaveBeenCalledOnce()
	expect(root!.attached).toBe(false)
	scene.dispose()
})


test('a retained template restores listeners without republishing refs', async () => {
	let calls: string[] = []

	class Child extends PaintComponent {}

	class View extends PaintComponent {

		/** Records whether the child is attached and fires `updated` to check listener availability. */
		record(child: Child | null) {
			calls.push(child ? 'ref ' + child.attached : 'clear')
			child?.fire('updated')
		}

		protected override render() {
			return paint`
				<PaintGroup>
					<Child :ref=${this.record}
						@updated=${() => calls.push('updated')}
						@connected=${() => calls.push('connected')}
						@will-disconnect=${() => calls.push('disconnect')} />
				</PaintGroup>
			`
		}
	}

	let scene = new PaintScene()
	let view = new View()
	for (let i = 0; i < 2; i++) {
		scene.mount(view)
		await scene.untilRendered()
		let expected = i === 0
			? ['ref true', 'updated', 'connected', 'updated']
			: ['connected', 'updated']
		expect(calls.splice(0)).toEqual(expected)
		view.remove()
		expect(calls.splice(0)).toEqual(['disconnect'])
	}
	scene.dispose()
})


test('a compiled once listener survives scene transfer without hiding disconnect or republishing a stale ref', async () => {
	let calls: string[] = []

	class Child extends PaintComponent {}

	class View extends PaintComponent {

		/** Records attachment and release through the same reference callback on both mounts. */
		record(child: Child | null) {
			calls.push(child ? 'ref ' + child.attached : 'clear')
		}

		protected override render() {
			return paint`<Child
				:ref=${this.record}
				@connected.once=${() => calls.push('once')}
				@will-disconnect=${() => calls.push('disconnect')}
			/>`
		}
	}

	let a = new PaintScene()
	let b = new PaintScene()
	let view = new View()
	a.mount(view)
	await a.untilRendered()
	let child = view.children[0]
	expect(calls.splice(0)).toEqual(['ref true', 'once'])

	b.mount(view)
	await b.untilRendered()
	expect(view.children[0]).toBe(child)
	expect(calls.splice(0)).toEqual(['disconnect'])

	view.remove()
	expect(calls).toEqual(['disconnect'])
	a.dispose()
	b.dispose()
})


test('a retained rendering parent connects before its static and dynamic children', async () => {
	let calls: string[] = []

	class Child extends PaintComponent {}
	class Other extends Child {}

	class Parent extends PaintComponent {

		/** The active child constructor, which can change while the parent stays mounted. */
		type: typeof Child = Child

		/** Records whether each referenced child is attached when the reference is assigned. */
		record(child: Child | null) {
			calls.push(child ? 'ref ' + child.attached : 'clear')
		}

		protected override render() {
			return paint`
				<Child :ref=${this.record} @connected=${() => calls.push('static')} />
				<${this.type} :ref=${this.record}
					@connected=${() => calls.push('dynamic')}
					@will-disconnect=${() => calls.push('disconnect')} />
			`
		}
	}

	class View extends PaintComponent {
		protected override render() {
			return paint`<Parent @connected=${() => calls.push('parent')} />`
		}
	}

	let scene = new PaintScene()
	let view = new View()
	for (let i = 0; i < 2; i++) {
		scene.mount(view)
		await scene.untilRendered()
		let expected = i === 0
			? ['parent', 'ref true', 'static', 'ref true', 'dynamic']
			: ['parent', 'static', 'dynamic']
		expect(calls.splice(0)).toEqual(expected)

		if (i === 0) {
			let parent = view.children[0] as Parent
			parent.type = Other
			await scene.untilRendered()
			expect(calls.splice(0)).toEqual(['clear', 'disconnect', 'ref true', 'dynamic'])
		}

		view.remove()
		expect(calls.splice(0)).toEqual(['disconnect'])
	}
	scene.dispose()
})


test('a ref clearing itself cannot remove an adjacent sibling twice', async () => {
	let node: Rect | null = null

	class View extends PaintComponent {

		/** Whether the first template is visible while its sibling stays mounted. */
		show = true

		/** Removes the referenced node when its reference is cleared. */
		record(value: Rect | null) {
			if (!value) {
				node?.remove()
			}
			node = value
		}

		protected override render() {
			return paint`
				<lu:if ${this.show}><Rect :ref=${this.record} /></lu:if>
				<Rect />
			`
		}
	}

	let scene = new PaintScene()
	let view = new View()
	scene.mount(view)
	await scene.untilRendered()
	let [first, second] = view.children
	expect(node).toBe(first)
	view.show = false
	await scene.untilRendered()
	expect(node).toBeNull()
	expect(view.children).toEqual([second])
	scene.dispose()
})


test('refs across multiple roots remain published when a component moves', async () => {
	let calls: string[] = []

	let onGroup = (node: PaintGroup | null) => calls.push(node ? 'group' : '-group')
	let onChild = (node: Rect | null) => calls.push(node ? 'child' : '-child')
	let onOther = (node: Rect | null) => calls.push(node ? 'other' : '-other')

	class View extends PaintComponent {
		protected override render() {
			return paint`
				<PaintGroup :ref=${onGroup}>
					<Rect :ref=${onChild} />
				</PaintGroup>
				<Rect :ref=${onOther} />
			`
		}
	}

	let a = new PaintScene()
	let b = new PaintScene()
	let view = new View()
	a.mount(view)
	await a.untilRendered()

	expect(calls.splice(0)).toEqual(['group', 'child', 'other'])

	b.mount(view)
	await b.untilRendered()
	expect(calls).toEqual([])
	a.dispose()
	b.dispose()
})


test('a single root releases its ref after replacement', async () => {
	let calls: (Rect | null)[] = []

	class View extends PaintComponent {

		/** Whether the mounted owner renders its template. */
		show = true

		/** Records reference changes through a callback shared across updates. */
		record(value: Rect | null) {
			calls.push(value)
		}

		protected override render() {
			return this.show ? paint`<Rect :ref=${this.record} />` : null
		}
	}

	let scene = new PaintScene()
	let view = new View()
	scene.mount(view)
	await scene.untilRendered()

	let root = view.children[0]
	expect(calls).toEqual([root])

	view.show = false
	await scene.untilRendered()
	expect(calls).toEqual([root, null])
	expect(root.attached).toBe(false)
	scene.dispose()
})


test('a manually created ref connects and disconnects only when its owner asks', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let assigned = vi.fn()
	let ref = new PaintRefBinding(rect, {})
	ref.update(assigned)

	scene.mount(rect)
	expect(assigned).not.toHaveBeenCalled()

	ref.afterConnectCallback(0)
	expect(assigned).toHaveBeenCalledExactlyOnceWith(rect)
	rect.remove()
	expect(assigned).toHaveBeenCalledOnce()
	ref.beforeDisconnectCallback(0)
	expect(assigned).toHaveBeenCalledOnce()
	ref.beforeDisconnectCallback(PartCallbackParameterMask.FromOwnStateChange)
	expect(assigned).toHaveBeenLastCalledWith(null)

	scene.mount(rect)
	expect(assigned).toHaveBeenCalledTimes(2)
	ref.dispose()
	scene.dispose()
})


test('direct listeners belong to the element even after its template is discarded', async () => {
	class View extends PaintComponent {

		/** Whether the component renders the entire result. Hiding it discards the template. */
		show = true

		/** The number of calls received by the original component. */
		hits = 0

		/** Records an event from the rectangle owned by the template. */
		record() {
			this.hits++
		}

		protected override render() {
			return this.show ? paint`<Rect @transition-enter-ended=${this.record} />` : null
		}
	}

	let scene = new PaintScene()
	let view = new View()
	scene.mount(view)
	await scene.untilRendered()
	let rect = view.children[0] as Rect
	expect(rect.hasListener('transition-enter-ended', view.record, view)).toBe(true)
	view.show = false
	await scene.untilRendered()
	expect(rect.attached).toBe(false)
	rect.fire('transition-enter-ended')
	expect(view.hits).toBe(1)
	scene.dispose()
})


test('a template releases refs and components in source order', async () => {
	let calls: string[] = []
	class Child extends PaintComponent {}

	class View extends PaintComponent {

		/** Whether the mounted owner renders the template containing both siblings. */
		show = true

		protected override render() {
			return this.show ? paint`
				<Child :ref=${this.first} @will-disconnect=${() => calls.push('will A')} />
				<Child :ref=${this.second} @will-disconnect=${() => calls.push('will B')} />
			` : null
		}

		/** Records reference changes for the first sibling. */
		first(value: Child | null) {
			calls.push(value ? 'set A' : 'clear A')
		}

		/** Records reference changes for the second sibling. */
		second(value: Child | null) {
			calls.push(value ? 'set B' : 'clear B')
		}
	}

	let scene = new PaintScene()
	let view = new View()
	scene.mount(view)
	await scene.untilRendered()
	expect(calls.splice(0)).toEqual(['set A', 'set B'])

	view.remove()
	expect(calls.splice(0)).toEqual(['will A', 'will B'])
	scene.mount(view)
	await scene.untilRendered()
	expect(calls).toEqual([])

	view.show = false
	await scene.untilRendered()
	expect(calls).toEqual(['clear A', 'will A', 'clear B', 'will B'])
	scene.dispose()
})


test('a leave callback detaching the root stops the live walk', () => {
	let scene = new PaintScene()
	let root = new Rect()
	let first = makePart()
	let second = makePart()
	let template = new PaintTemplateMaker(() => ({
		roots: [root],
		parts: [first, PartPositionType.DirectChildNode, second, PartPositionType.DirectChildNode],
	})).make(null)
	scene.mount(root)
	template.afterConnectCallback(0)

	first.beforeDisconnectCallback.mockImplementationOnce(() => {
		template.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
		root.remove()
	})
	template.leave()
	expect(root.attached).toBe(false)
	expect(second.beforeDisconnectCallback.mock.calls).toEqual([[PartCallbackParameterMask.MoveImmediately]])
	scene.dispose()
})


test('an interrupted leave restores bindings without re-registering direct events', async () => {
	let scene = new PaintScene()
	let group = new PaintGroup()
	let leaf = new Rect()
	let listener = vi.fn()
	group.on('transition-leave-ended', listener)
	let parent = makePart()
	let child = makePart()
	let leave = Promise.withResolvers<void>()
	group.appendChild(leaf)
	let template = new PaintTemplateMaker(() => ({
		roots: [group],
		parts: [parent, PartPositionType.DirectChildNode, child, PartPositionType.Normal],
	})).make(null)
	let slot = new PaintTemplateSlot(scene.root)
	slot.afterConnectCallback(0)
	slot.updateExternalTemplate(template, [])
	expect(group.hasListener('transition-leave-ended', listener)).toBe(true)

	parent.beforeDisconnectCallback.mockReturnValueOnce(leave.promise)
	slot.updateExternalTemplate(null, [])
	expect(group.attached).toBe(true)
	expect(parent.beforeDisconnectCallback.mock.calls[0][0] & PartCallbackParameterMask.AsDirectNode).toBeTruthy()
	expect(child.beforeDisconnectCallback.mock.calls[0][0] & PartCallbackParameterMask.AsDirectNode).toBeFalsy()
	group.fire('transition-leave-ended')
	expect(listener).toHaveBeenCalledOnce()

	slot.updateExternalTemplate(template, [])
	leave.resolve()
	await scene.transitions.untilEnd()
	expect(group.attached).toBe(true)
	expect(child.afterConnectCallback).toHaveBeenCalledTimes(2)
	group.fire('transition-leave-ended')
	expect(listener).toHaveBeenCalledTimes(2)

	slot.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
	group.fire('transition-leave-ended')
	expect(listener).toHaveBeenCalledTimes(3)
	scene.dispose()
})


test('a ref can assign a resource without retaining the detached element', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let gradient = new LinearGradient()
	let ref = new PaintRefBinding(rect, {})
	ref.update(value => {
		if (value) {
			rect.fill = gradient
		}
	})

	scene.mount(rect)
	ref.afterConnectCallback(0)
	rect.remove()
	let invalidate = vi.spyOn(rect, 'invalidatePaint')
	gradient.invalidate()
	expect(invalidate).not.toHaveBeenCalled()

	scene.mount(rect)
	gradient.invalidate()
	expect(invalidate).toHaveBeenCalledOnce()
	scene.dispose()
})


test('a child removing itself during connection leaves the next sibling connected', () => {
	let scene = new PaintScene()
	let group = new PaintGroup()
	let child = new PaintComponent()
	let sibling = new Rect()
	let connected = vi.fn()
	child.onConnected = () => child.remove()
	child.on('connected', connected)
	group.append(child, sibling)

	scene.mount(group)
	scene.connectComponent(child)
	expect(child.attached).toBe(false)
	expect(sibling.scene).toBe(scene)
	expect(connected).not.toHaveBeenCalled()
	scene.dispose()
})


test('removing a parent during attachment stops the remaining child callbacks', () => {
	let scene = new PaintScene()
	let group = new PaintGroup()
	let sibling = new Rect()
	let attach = vi.spyOn(sibling, '$attach')

	/** Removes the group before the next sibling attaches. */
	class Child extends Rect {

		protected override onAttach() {
			super.onAttach()
			group.remove()
		}
	}

	group.append(new Child(), sibling)

	scene.mount(group)
	expect(attach).not.toHaveBeenCalled()
	expect(sibling.scene).toBeNull()
	scene.dispose()
})


test('removal by a ref defers later bindings until the next mount', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let ref = new PaintRefBinding(rect, {})
	let drag = new PaintPartDelegator(draggable, rect, {})
	drag.update(true, true)
	let template = new PaintTemplateMaker(() => ({
		roots: [rect],
		parts: [ref, PartPositionType.DirectChildNode, drag, PartPositionType.DirectChildNode],
	})).make(null)
	ref.update(value => {
		if (value) {
			template.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
			rect.remove()
		}
	})

	scene.mount(rect)
	template.afterConnectCallback(0)
	expect(rect.hasListeners()).toBe(false)
	ref.update(() => {})
	scene.mount(rect)
	template.afterConnectCallback(0)
	expect(rect.hasListeners()).toBe(true)
	template.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
	rect.remove()
	expect(rect.hasListeners()).toBe(false)
	drag.dispose()
	scene.dispose()
})


test('a child removing its host during connection cancels the host update', async () => {
	class Child extends PaintComponent {}

	/** Represents a host that removes itself as its first content slot connects. */
	class Host extends PaintComponent {

		protected override render() {
			return paint`<Child @connected=${() => this.remove()} />`
		}
	}

	let scene = new PaintScene()
	let host = new Host()
	let updated = vi.fn()
	host.on('updated', updated)
	scene.mount(host)
	await scene.untilRendered()

	expect(host.connected).toBe(false)
	expect(updated).not.toHaveBeenCalled()
	scene.dispose()
})


test('a synchronous remount publishes only the surviving connection', () => {
	let scene = new PaintScene()
	let child = new PaintComponent()
	let connected = vi.fn()
	child.on('connected', connected)
	vi.spyOn(child, 'onConnected').mockImplementationOnce(() => {
		child.remove()
		scene.mount(child)
	})

	scene.mount(child)
	expect(connected).toHaveBeenCalledOnce()
	scene.dispose()
})


test('removal during leave reversal stops later bindings', async () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let sibling = new Rect()
	let destination = new PaintGroup()
	let leave = Promise.withResolvers<void>()
	let transition = makePart()
	let later = makePart()
	transition.beforeDisconnectCallback.mockReturnValueOnce(leave.promise)
	let template = new PaintTemplateMaker(() => ({
		roots: [rect],
		parts: [transition, PartPositionType.DirectChildNode, later, PartPositionType.DirectChildNode],
	})).make(null)
	scene.root.append(rect, sibling, destination)
	template.afterConnectCallback(0)

	let pending = template.leave()
	transition.afterConnectCallback.mockImplementationOnce(() => {
		template.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
		rect.remove()
	})
	destination.appendChild(rect)
	template.afterConnectCallback(0)
	leave.resolve()
	await pending

	expect(later.afterConnectCallback).toHaveBeenCalledOnce()
	expect(rect.parent).toBeNull()
	expect(scene.root.children).toEqual([sibling, destination])
	scene.dispose()
})


test('a pattern removing its consumer stops later resources', () => {
	let scene = new PaintScene()
	let rect = new Rect()
	let content = new PaintComponent()
	let stroke = new LinearGradient()
	content.onConnected = () => rect.remove()
	rect.fill = new Pattern(content)
	rect.stroke = stroke
	scene.mount(rect)
	expect(rect.attached).toBe(false)
	let invalidate = vi.spyOn(rect, 'invalidatePaint')
	stroke.invalidate()
	expect(invalidate).not.toHaveBeenCalled()
	scene.dispose()
})
