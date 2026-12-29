import './setup'
import {expect, test, vi} from 'vitest'
import {PartCallbackParameterMask, PartPositionType} from 'lupos'
import {draggable, LinearGradient, PaintComponent, PaintGroup, PaintPartDelegator, PaintRefBinding, PaintTemplateMaker, PaintTemplateSlot, PaintScene, Pattern, Rect, paint} from 'lupos.paint'


/** Record both connection order and the position mask used for a leave. */
function makePart() {
	return {
		afterConnectCallback: vi.fn(),
		beforeDisconnectCallback: vi.fn(),
		dispose: vi.fn(),
	}
}


test('a retained template restores listeners without republishing refs', async () => {
	let calls: string[] = []

	class Child extends PaintComponent {}

	class View extends PaintComponent {

		/** The first publication must see the scene and all listeners. */
		record(child: Child | null) {
			calls.push(child ? 'ref ' + child.connected : 'clear')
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
		/** Keep the same ref callback through both mounts. */
		record(child: Child | null) {
			calls.push(child ? 'ref ' + child.connected : 'clear')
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

		/** Swap the dynamic child without replacing the parent. */
		type: typeof Child = Child

		/** Record the physical state of each published child. */
		record(child: Child | null) {
			calls.push(child ? 'ref ' + child.connected : 'clear')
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

		/** Toggle the first template while the sibling remains mounted. */
		show = true

		/** A release callback can remove its own target. */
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

		/** Replace the entire template while the owner stays mounted. */
		show = true

		/** Keep the same callback across updates. */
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
	expect(root.connected).toBe(false)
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


test('listener-only templates disconnect when the slot releases them', () => {
	let listener = makePart()
	let template = new PaintTemplateMaker(() => ({
		roots: [new Rect()],
		listeners: [listener],
	})).make(null)

	template.afterConnectCallback(0)
	template.leave()
	expect(listener.beforeDisconnectCallback).toHaveBeenCalledOnce()
	template.dispose()
	expect(listener.dispose).toHaveBeenCalledOnce()
})


test('a template releases refs and components in source order', async () => {
	let calls: string[] = []
	class Child extends PaintComponent {}

	class View extends PaintComponent {
		/** Keep the owner mounted while its template disappears. */
		show = true

		protected override render() {
			return this.show ? paint`
				<Child :ref=${this.first} @will-disconnect=${() => calls.push('will A')} />
				<Child :ref=${this.second} @will-disconnect=${() => calls.push('will B')} />
			` : null
		}

		/** Record publications separately for each sibling. */
		first(value: Child | null) {
			calls.push(value ? 'set A' : 'clear A')
		}

		/** Record the other ref. */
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
	expect(root.connected).toBe(false)
	expect(second.beforeDisconnectCallback.mock.calls).toEqual([[PartCallbackParameterMask.MoveImmediately]])
	scene.dispose()
})


test('an interrupted leave restores bindings while event listeners follow physical attachment', async () => {
	let scene = new PaintScene()
	let group = new PaintGroup()
	let leaf = new Rect()
	let listener = makePart()
	let parent = makePart()
	let child = makePart()
	let leave = Promise.withResolvers<void>()
	group.appendChild(leaf)
	let template = new PaintTemplateMaker(() => ({
		roots: [group],
		parts: [parent, PartPositionType.DirectChildNode, child, PartPositionType.Normal],
		listeners: [listener],
	})).make(null)
	let slot = new PaintTemplateSlot(scene.root)
	slot.afterConnectCallback(0)
	slot.updateExternalTemplate(template, [])
	expect(listener.afterConnectCallback).toHaveBeenCalledBefore(parent.afterConnectCallback)

	parent.beforeDisconnectCallback.mockReturnValueOnce(leave.promise)
	slot.updateExternalTemplate(null, [])
	expect(group.connected).toBe(true)
	expect(parent.beforeDisconnectCallback.mock.calls[0][0] & PartCallbackParameterMask.AsDirectNode).toBeTruthy()
	expect(child.beforeDisconnectCallback.mock.calls[0][0] & PartCallbackParameterMask.AsDirectNode).toBeFalsy()
	expect(listener.beforeDisconnectCallback).not.toHaveBeenCalled()

	slot.updateExternalTemplate(template, [])
	leave.resolve()
	await scene.transitions.untilEnd()
	expect(group.connected).toBe(true)
	expect(child.afterConnectCallback).toHaveBeenCalledTimes(2)
	expect(listener.afterConnectCallback).toHaveBeenCalledOnce()

	slot.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
	expect(listener.beforeDisconnectCallback).toHaveBeenCalledWith(PartCallbackParameterMask.MoveImmediately)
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
	expect(sibling.scene).toBe(scene)
	expect(connected).not.toHaveBeenCalled()
	scene.dispose()
})


test('removing a parent during connection stops the remaining child callbacks', () => {
	let scene = new PaintScene()
	let group = new PaintGroup()
	let child = new PaintComponent()
	let sibling = new Rect()
	let attach = vi.spyOn(sibling, '$connect')
	child.onConnected = () => group.remove()
	group.append(child, sibling)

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
	expect(rect.connected).toBe(false)
	let invalidate = vi.spyOn(rect, 'invalidatePaint')
	stroke.invalidate()
	expect(invalidate).not.toHaveBeenCalled()
	scene.dispose()
})
