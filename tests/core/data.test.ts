import {runTracked, untrack} from 'lupos'
import './setup'
import {JSONPatcher} from 'ff-kit'
import {expect, test, vi} from 'vitest'
import {DataHistory, DataModifier} from '../../out/index.js'
import type {DataId, DataPatch} from '../../out/index.js'


/** Minimal heterogeneous document with nested identity. */
interface Item {

	/** Editable node fields. */
	data: {id: DataId, text: string, color?: string, tags: string[]}

	/** Ordinary descendants. */
	children?: Item[]

	/** Leaf-only annotations. */
	summaries?: Item[]
}


/** Construct a mutable node. */
function item(id: DataId, children?: Item[]): Item {
	let node: Item = {data: {id, text: String(id), tags: ['x', 'y']}}
	if (children) {
		node.children = children
	}
	return node
}

/** Use both numeric and string identities and an optional child collection. */
function documentStore() {
	let store = new DataModifier<Item, 'minder' | 'branch' | 'summary', DataId>({
		idOf: node => node.data.id,
		rootType: 'minder',
		childKeys: {branch: 'children', summary: 'summaries'},
		canContain: parent => parent !== 'summary',
	})
	let root = item(0, [item('a', [item('b', [item('d')]), item('c')]), item('0')])
	root.summaries = [item('s')]
	store.setRoot(root)
	return store
}

/** Export traversal identity in visit order. */
function ids(nodes: Iterable<Item>) {
	return Array.from(nodes, node => node.data.id)
}


test('indexes nested typed collections and walks ancestors and siblings', () => {
	let store = documentStore()
	expect(store.size).toBe(7)
	expect(store.getType(0)).toBe('minder')
	expect(store.getType('s')).toBe('summary')
	expect(store.getParent('0')).toBe(store.rootItem)
	expect(store.depthOf('d')).toBe(3)
	expect(store.indexOf('s')).toBe(0)
	expect(store.previousSiblingOf('b')).toBeNull()
	expect(store.nextSiblingOf('c')).toBeNull()
	expect(store.previousSiblingOf('c')).toBe(store.get('b'))
	expect(store.nextSiblingOf('b')).toBe(store.get('c'))
	expect(ids(store.walk())).toEqual([0, 'a', 'b', 'd', 'c', '0', 's'])
	expect(ids(store.walk(0, ['summary']))).toEqual(['s'])
	expect(ids(store.walkAncestors('d'))).toEqual(['b', 'a', 0])
	expect(ids(store.walkDescendants('a'))).toEqual(['b', 'd', 'c'])
	store.clear()
	expect(store.size).toBe(0)
	expect([...store.walk()]).toEqual([])
})

test('rejects invalid documents without losing the existing root', () => {
	let store = documentStore()
	let root = store.rootItem
	let cycle = item(1)
	cycle.children = [cycle]
	expect(() => store.setRoot(cycle)).toThrow()
	expect(() => store.setRoot(item(1, [item(2), item(2)]))).toThrow()
	expect(() => store.setRoot({...item(1), summaries: [item(2, [item(3)])]})).toThrow()
	expect(store.rootItem).toBe(root)
	expect(store.size).toBe(7)
})

test('indexes deep trees iteratively', () => {
	let store = documentStore()
	let root = item(0)
	for (let i = 1; i <= 12000; i++) {
		root = item(i, [root])
	}
	store.setRoot(root)
	expect(store.depthOf(0)).toBe(12000)
	expect([...store.walk()]).toHaveLength(12001)
})

test('applies JSONPatcher selectors and replays an independent wire snapshot', () => {
	let store = documentStore()
	let patch = new JSONPatcher()
		.insert(['data', 'tags'], 'first', 0)
		.set(['data', 'tags', {value: 'x'}], 'changed')
		.toPatch()
	let result = store.patch('a', patch)
	let other = documentStore()
	other.apply(JSON.parse(JSON.stringify(result.patch)))
	expect(other.rootItem).toEqual(store.rootItem)
	expect(store.getMust('a').data.tags).toEqual(['first', 'changed', 'y'])
	store.apply(result.undo)
	expect(store.getMust('a').data.tags).toEqual(['x', 'y'])
})

test('concatenates nested steps using current array positions', () => {
	let store = documentStore()
	let before = structuredClone(store.rootItem)
	let result = store.transaction(() => {
		store.set('a', ['rows'], [{text: 'existing'}])
		store.splice('a', ['rows'], 0, 0, [{text: 'new'}])
		store.set('a', ['rows', {index: 0}, 'text'], 'first')
	})
	expect(result.patch).toEqual([
		{type: 'set', id: 'a', path: ['rows'], after: [{text: 'existing'}]},
		{type: 'splice', id: 'a', path: ['rows'], index: 0, deleteCount: 0, values: [{text: 'new'}]},
		{type: 'set', id: 'a', path: ['rows', {index: 0}, 'text'], after: 'first'},
	])
	expect(store.get('a')).toMatchObject({rows: [{text: 'first'}, {text: 'existing'}]})
	let other = documentStore()
	other.apply(result.patch)
	expect(other.rootItem).toEqual(store.rootItem)
	other.apply(result.undo)
	expect(other.rootItem).toEqual(before)
})

test('moves subtrees by ID and restores optional collections and original references', () => {
	let store = documentStore()
	let before = structuredClone(store.rootItem)
	let child = store.getMust('b')
	let descendant = store.getMust('d')
	let result = store.moveChild('b', '0')
	expect(store.getParentId('b')).toBe('0')
	expect(store.getMust('0').children![0]).toBe(child)
	expect(result.patch[0]).toMatchObject({type: 'move', from: {id: 'a', path: ['children']}})
	expect(result.undo[0]).toMatchObject({position: {before: {id: 'c'}}})
	let redo = store.apply(result.undo)
	expect(store.rootItem).toEqual(before)
	expect(store.getMust('d')).toBe(descendant)
	store.apply(redo.undo)
	expect(store.getParentId('b')).toBe('0')
})

test('supports order, same-parent moves, insertion and removal', () => {
	let store = documentStore()
	let before = structuredClone(store.rootItem)
	let result = store.transaction(() => {
		store.insertChild('a', 'branch', item('e', [item('f')]), {before: {id: 'c'}})
		store.moveChild('b', 'a', {after: {id: 'c'}})
		expect(ids(store.getChildren('a'))).toEqual(['e', 'c', 'b'])
		store.apply([{type: 'order', id: 'a', path: ['children'], after: [{id: 'c'}, {id: 'b'}, {id: 'e'}]}])
		expect(ids(store.getChildren('a'))).toEqual(['c', 'b', 'e'])
		store.removeChild('e')
		expect(store.has('f')).toBe(false)
	})
	expect(result.changedIds.has('f')).toBe(true)
	store.apply(result.undo)
	expect(store.rootItem).toEqual(before)
})

test('rejects structural bypasses, stale sources, duplicate IDs and cycles atomically', () => {
	let store = documentStore()
	let before = structuredClone(store.rootItem)
	let child = store.getMust('b')
	let listener = vi.fn()
	store.onChange(listener)
	let failures = [
		() => store.moveChild('a', 'd'),
		() => store.removeChild(0),
		() => store.set('a', ['children'], []),
		() => store.set('a', ['children', {id: 'c'}, 'data', 'text'], 'bad'),
		() => store.set('a', ['data', 'id'], 'rename'),
		() => store.delete('a', ['data']),
		() => store.insertChild(0, 'branch', item('e', [item('b')])),
		() => store.insertChild('s', 'branch', item(5)),
		() => store.moveChild('b', '0', {after: {id: 'missing'}}),
		() => store.apply([{type: 'move', id: 0, path: ['children'], member: {id: 'b'}, position: -1}]),
	]

	for (let fail of failures) {
		expect(() => store.transaction(() => {
			store.set('c', ['data', 'text'], 'temporary')
			fail()
		})).toThrow()
		expect(store.rootItem).toEqual(before)
		expect(store.get('b')).toBe(child)
	}
	expect(listener).not.toHaveBeenCalled()
})

test('rolls back a mixed batch and retains removed node references', () => {
	let store = documentStore()
	let child = store.getMust('b')
	let before = structuredClone(store.rootItem)
	let patch: DataPatch = [
		{type: 'delete', id: 'a', path: ['children', {id: 'b'}]},
		{type: 'insert', id: 0, path: ['children'], value: item('z'), position: -1},
		{type: 'set', id: 'missing', path: ['data'], after: {}},
	]
	expect(() => store.apply(patch)).toThrow()
	expect(store.rootItem).toEqual(before)
	expect(store.get('b')).toBe(child)
	expect(store.has('z')).toBe(false)
})

test('nested savepoints roll back independently and publish one outer result', () => {
	let store = documentStore()
	let listener = vi.fn()
	store.onChange(listener)
	let result = store.transaction(() => {
		store.set('a', ['data', 'text'], 'outer')
		expect(() => store.transaction(() => {
			store.moveChild('b', '0')
			store.removeChild('bad')
		})).toThrow()
		expect(listener).not.toHaveBeenCalled()
		store.set('b', ['data', 'text'], 'inner')
	})
	expect(result.changedIds).toEqual(new Set(['a', 'b']))
	expect(store.getParentId('b')).toBe('a')
	expect(listener).toHaveBeenCalledTimes(1)
})

test('explicit sessions isolate remote work and reject conflicts', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	let transaction = store.beginTransaction()
	store.set('a', ['data', 'text'], 'local')
	expect(() => store.apply([], {origin: 'remote'})).toThrow()
	transaction.pause()
	store.apply([{type: 'set', id: 'b', path: ['data', 'text'], after: 'remote'}], {origin: 'remote'})
	expect(() => store.set('a', ['data', 'text'], 'conflict')).toThrow()
	transaction.resume()
	transaction.commit()
	expect(() => transaction.commit()).toThrow()
	history.undo()
	expect(store.getMust('a').data.text).toBe('a')
	expect(store.getMust('b').data.text).toBe('remote')
})

test('observed assignments, deletes and array methods record once and replay without recursion', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	let before = structuredClone(store.rootItem)
	let view = store.observe(store.getMust('a'))
	expect(view).toBe(store.observe(store.getMust('a')))
	expect(view.children![0]).toBe(store.observe(store.getMust('b')))
	let result = store.transaction(() => {
		view.data.color = 'red'
		delete view.data.color
		view.children![0].data.text = 'nested'
		expect(view.data.tags.push('c')).toBe(3)
		expect(view.data.tags.splice(0, 1)).toEqual(['x'])
		view.data.tags[0] = 'b'
		view.data.tags.reverse()
		view.data.tags.length = 1
	})
	expect(result.patch).toHaveLength(8)
	expect(view.data.tags).toEqual(['c'])
	expect(() => view.children!.pop()).toThrow()
	history.undo()
	expect(store.rootItem).toEqual(before)
	expect(history.canUndo()).toBe(false)
	store.setRoot(item(0))
	expect(() => view.data.text = 'stale').toThrow()
	expect(history.canRedo()).toBe(false)
})

test('observed array ends produce direct reversible splices and preserve native results', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	let tags = store.observe(store.getMust('a')).data.tags
	let result = store.transaction(() => {
		expect(tags.unshift('x', 'z')).toBe(4)
		expect(tags.push('a', 'b')).toBe(6)
		expect(tags.shift()).toBe('x')
		expect(tags.pop()).toBe('b')
		expect(tags.unshift()).toBe(4)
		expect(tags.push()).toBe(4)
	})
	expect(result.patch).toMatchObject([
		{type: 'splice', index: 0, deleteCount: 0, values: ['x', 'z']},
		{type: 'splice', index: 4, deleteCount: 0, values: ['a', 'b']},
		{type: 'splice', index: 0, deleteCount: 1, values: []},
		{type: 'splice', index: 4, deleteCount: 1, values: []},
	])
	expect(tags).toEqual(['z', 'x', 'y', 'a'])
	history.undo()
	expect(tags).toEqual(['x', 'y'])
	history.redo()
	expect(tags).toEqual(['z', 'x', 'y', 'a'])

	tags.length = 0
	let empty = store.transaction(() => {
		expect(tags.pop()).toBeUndefined()
		expect(tags.shift()).toBeUndefined()
	})
	expect(empty.patch).toHaveLength(0)
})

test('paused sessions refresh touched IDs on each pause and release them on rollback', () => {
	let store = documentStore()
	let first = store.beginTransaction()
	store.set('a', ['data', 'text'], 'first')
	first.pause()
	let second = store.beginTransaction()
	store.set('b', ['data', 'text'], 'second')
	second.pause()
	first.resume()
	store.set('c', ['data', 'text'], 'more')
	first.pause()
	expect(() => store.set('c', ['data', 'text'], 'conflict')).toThrow('Conflicting')
	expect(() => store.set('b', ['data', 'text'], 'conflict')).toThrow('Conflicting')
	first.resume()
	first.rollback()
	store.set('c', ['data', 'text'], 'released')
	second.resume()
	second.rollback()
	expect(store.getMust('b').data.text).toBe('b')
	expect(store.getMust('c').data.text).toBe('released')
})

test('merges continuous edits and enforces retention limits', () => {
	let store = documentStore()
	let history = new DataHistory(store, {maxEntries: 1})
	for (let text of ['one', 'two', 'three']) {
		store.transaction(() => store.set('a', ['data', 'text'], text), {mergeKey: 'typing'})
	}
	expect(history.undo()!.patch).toHaveLength(1)
	expect(store.getMust('a').data.text).toBe('a')
	history.redo()
	expect(store.getMust('a').data.text).toBe('three')
	store.set('c', ['data', 'text'], 'last')
	history.undo()
	expect(history.canUndo()).toBe(false)
	history.dispose()
	let limited = new DataHistory(store, {maxBytes: 1})
	store.set('a', ['data', 'text'], 'large')
	expect(limited.canUndo()).toBe(false)
})

test('unrelated remote edits separate local merge groups and preserve replay labels', () => {
	for (let id of ['a', 'b']) {
		let store = documentStore()
		let history = new DataHistory(store, {mergeInterval: Infinity, maxBytes: 1024})
		let path = ['data', 'text']
		store.transaction(() => store.set('a', path, 'one'), {mergeKey: 'typing', label: 'first'})
		store.apply([{type: 'set', id, path: ['data', 'color'], after: 'blue'}], {origin: 'remote'})
		store.transaction(() => store.set('a', path, 'two'), {mergeKey: 'typing', label: 'second'})

		expect(history.undo()!.label).toBe('second')
		expect(store.getMust('a').data.text).toBe('one')
		expect(history.undo()!.label).toBe('first')
		expect(store.getMust('a').data.text).toBe('a')
		expect(store.getMust(id).data.color).toBe('blue')
	}
})

test('remote edits reuse unchanged history and still discard later conflicts on both stacks', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	store.set('a', ['data', 'text'], 'local')
	store.set('a', ['data', 'color'], 'red')
	history.undo()

	let compact = vi.spyOn(JSONPatcher, 'compact')
	try {
		store.apply([{type: 'set', id: 'a', path: ['data', 'tags'], after: ['new']}], {origin: 'remote'})
		expect(compact).not.toHaveBeenCalled()
	}
	finally {
		compact.mockRestore()
	}

	expect(history.canUndo()).toBe(true)
	expect(history.canRedo()).toBe(true)
	store.apply([{type: 'set', id: 'a', path: ['data', 'color'], after: 'blue'}], {origin: 'remote'})
	expect(history.canRedo()).toBe(false)
	history.undo()
	expect(store.getMust('a').data).toMatchObject({text: 'a', color: 'blue', tags: ['new']})
})

test('selective undo and redo protect remote edits and follow moved targets', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	store.transaction(() => {
		store.set('b', ['data', 'text'], 'local')
		store.set('b', ['data', 'color'], 'red')
	})
	store.apply([
		{type: 'move', id: '0', path: ['children'], member: {id: 'b'}, from: {id: 'a', path: ['children']}, position: -1},
		{type: 'set', id: 'b', path: ['data', 'color'], after: 'blue'},
	], {origin: 'remote'})
	history.undo()
	expect(store.getMust('b').data).toMatchObject({text: 'b', color: 'blue'})
	expect(store.getParentId('b')).toBe('0')
	store.apply([{type: 'set', id: 'b', path: ['data', 'text'], after: 'remote'}], {origin: 'remote'})
	expect(history.canRedo()).toBe(false)
})

test('one remote transaction filters undo and redo independently for numeric and string ids', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	store.transaction(() => {
		store.set(0, ['data', 'text'], 'root')
		store.set('0', ['data', 'text'], 'child')
	})
	store.transaction(() => {
		store.set(0, ['data', 'color'], 'red')
		store.set('0', ['data', 'color'], 'green')
	})
	history.undo()

	store.apply([
		{type: 'set', id: 0, path: ['data', 'text'], after: 'remote'},
		{type: 'set', id: '0', path: ['data', 'color'], after: 'blue'},
	], {origin: 'remote'})

	expect(history.undo()!.patch.map(change => change.id)).toEqual(['0'])
	history.redo()
	expect(history.redo()!.patch.map(change => change.id)).toEqual([0])
	expect(store.getMust(0).data).toMatchObject({text: 'remote', color: 'red'})
	expect(store.getMust('0').data).toMatchObject({text: 'child', color: 'blue'})
})

test('removing a subtree remotely discards pending descendant edits', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	store.set('d', ['data', 'text'], 'local')
	store.apply([{type: 'delete', id: 0, path: ['children', {id: 'a'}]}], {origin: 'remote'})
	expect(history.canUndo()).toBe(false)
})

test('Lupos dependencies receive committed writes only', () => {
	let store = documentStore()
	let view = store.observe(store.getMust('a'))
	let watcher = {iid: 42, willUpdate: vi.fn(), update: vi.fn()}
	runTracked(watcher, () => view.data.text)
	let edit = store.beginTransaction()
	view.data.text = 'temporary'
	edit.rollback()
	expect(watcher.willUpdate).not.toHaveBeenCalled()
	store.transaction(() => {
		view.data.text = 'one'
		view.data.text = 'two'
	})
	expect(watcher.willUpdate).toHaveBeenCalledTimes(1)
	untrack(watcher)
})

test('nested array views follow shifted anonymous objects and reject detached writes', () => {
	let store = documentStore()
	store.set('a', ['rows'], [{text: 'existing'}])
	let view = store.observe(store.getMust('a')) as Item & {rows: {text: string}[]}
	let row = view.rows[0]
	view.rows.unshift({text: 'new'})
	row.text = 'updated'
	expect(view.rows[1].text).toBe('updated')
	view.rows.pop()
	expect(() => row.text = 'stale').toThrow()
})

test('a remote edit protects a newly inserted subtree and its optional collection', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	store.insertChild('0', 'branch', item('new'))
	store.apply([{type: 'set', id: 'new', path: ['data', 'text'], after: 'remote'}], {origin: 'remote'})
	expect(history.canUndo()).toBe(false)
	expect(store.getMust('new').data.text).toBe('remote')
})

test('remote ordering supersedes local moves in either history stack', () => {
	for (let redo of [false, true]) {
		let store = documentStore()
		store.setRoot(item(0, [item('a'), item('b'), item('c'), item('d')]))
		let history = new DataHistory(store)
		store.moveChild('a', 0, -1)
		if (redo) {
			history.undo()
		}

		let order = ['b', 'c', 'a', 'd']
		store.apply([{
			type: 'order', id: 0, path: ['children'], after: order.map(id => ({id})),
		}], {origin: 'remote'})
		expect(redo ? history.canRedo() : history.canUndo()).toBe(false)
		expect(ids(store.getChildren(0))).toEqual(order)
	}
})

test('undo skips a superseded move and handles a removed anchor', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	store.moveChild('b', '0')
	store.apply([{type: 'delete', id: 'a', path: ['children', {id: 'c'}]}], {origin: 'remote'})
	history.undo()
	expect(store.getParentId('b')).toBe('a')
	history.redo()
	store.apply([{
		type: 'move', id: 0, path: ['children'], from: {id: '0', path: ['children']},
		member: {id: 'b'}, position: 0,
	}], {origin: 'remote'})
	expect(history.canUndo()).toBe(false)
})

test('seeded mixed structural edits can be undone and redone', () => {
	let store = documentStore()
	let history = new DataHistory(store, {maxEntries: 200})
	let states = [structuredClone(store.rootItem)]
	let seed = 183
	let random = (size: number) => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
		return seed % size
	}

	for (let i = 0; i < 100; i++) {
		let parent = random(2) ? 'a' : '0'
		let children = store.getChildren(parent)
		let child = children[random(children.length)]
		let result = store.transaction(() => {
			if (!child || random(3) === 0) {
				store.insertChild(parent, 'branch', item('test' + i), random(children.length + 1))
			}
			else if (random(3) === 0) {
				store.removeChild(child.data.id)
			}
			else {
				store.moveChild(child.data.id, parent === 'a' ? '0' : 'a')
			}
			store.set(parent, ['data', 'text'], 'step' + i)
		})
		expect(result.patch.length).toBeGreaterThan(0)
		states.push(structuredClone(store.rootItem))
	}

	for (let i = states.length - 2; i >= 0; i--) {
		history.undo()
		expect(store.rootItem).toEqual(states[i])
		expect(store.size).toBe([...store.walk()].length)
	}
	for (let i = 1; i < states.length; i++) {
		history.redo()
		expect(store.rootItem).toEqual(states[i])
	}
})

test('observed nested fields use the ID selector for identified JSON array members', () => {
	let store = documentStore()
	store.set('a', ['rows'], [{id: 12, text: 'existing'}])
	let view = store.observe(store.getMust('a')) as Item & {rows: {id: number, text: string}[]}
	let result = store.transaction(() => {
		view.rows[0].text = 'changed'
	})
	expect(result.patch[0].path).toEqual(['rows', {id: 12}, 'text'])
	store.apply(result.undo)
	expect(view.rows[0].text).toBe('existing')
	expect(() => view.children = []).toThrow()
})

test('rejects transient structural selectors and malformed operations', () => {
	let store = documentStore()
	expect(() => store.moveChild('b', 'a', {after: {index: 1}})).toThrow()
	expect(() => store.apply([{type: 'order', id: '0', path: ['children'], after: []}])).toThrow()
	let malformed = JSON.parse('[{"type":"insert","id":0,"path":["children"],"value":{"data":{"id":7}}}]')
	expect(() => store.apply(malformed)).toThrow()
	expect(store.size).toBe(7)
})

test('a fresh edit clears redo, and restore clears both history directions', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	store.set('b', ['data', 'text'], 'new')
	history.undo()
	store.set('c', ['data', 'text'], 'fresh')
	expect(history.canRedo()).toBe(false)
	store.apply([{type: 'set', id: 'c', path: ['data', 'text'], after: 'restored'}], {origin: 'restore'})
	expect(history.canUndo()).toBe(false)
})

test('reading a missing optional field subscribes to its first assignment', () => {
	let store = documentStore()
	let view = store.observe(store.getMust('a'))
	let watcher = {iid: 43, willUpdate: vi.fn(), update: vi.fn()}
	expect(runTracked(watcher, () => view.data.color)).toBeUndefined()
	view.data.color = 'green'
	expect(watcher.willUpdate).toHaveBeenCalledTimes(1)
	untrack(watcher)
})

test('replays consecutive positional deletions and their inverses through history', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	let change: DataPatch[number] = {type: 'delete', id: 'a', path: ['data', 'tags', {index: 0}]}
	store.apply([change, change])
	expect(store.getMust('a').data.tags).toEqual([])
	history.undo()
	expect(store.getMust('a').data.tags).toEqual(['x', 'y'])
	history.redo()
	expect(store.getMust('a').data.tags).toEqual([])
})

test('equivalent assignments retain observed objects and create no history', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	let node = store.getMust('a')
	let view = store.observe(node).data
	let listener = vi.fn()
	store.onChange(listener)
	store.set('a', ['data'], structuredClone(node.data))
	expect(store.observe(node).data).toBe(view)
	expect(listener).not.toHaveBeenCalled()
	expect(history.canUndo()).toBe(false)
	view.text = 'edited'
	expect(node.data.text).toBe('edited')
	history.undo()
	expect(view.text).toBe('a')
})

test('remote replacement protects descendants and preserves independent undo', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	store.transaction(() => {
		store.set('d', ['data', 'text'], 'local')
		store.set('c', ['data', 'text'], 'other')
	})

	let replacement = item('d')
	replacement.data.text = 'remote'
	store.apply([
		{type: 'delete', id: 'a', path: ['children', {id: 'b'}]},
		{type: 'insert', id: 'a', path: ['children'], value: item('b', [replacement]), position: 0},
	], {origin: 'remote'})

	history.undo()
	expect(store.getMust('d').data.text).toBe('remote')
	expect(store.getMust('c').data.text).toBe('c')
})

test('remote ID reuse prunes conflicting subtree restoration and redo', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	store.set('c', ['data', 'text'], 'other')
	store.set('b', ['data', 'text'], 'local')
	store.apply([{type: 'order', id: 'a', path: ['children'], after: [{id: 'c'}, {id: 'b'}]}])
	store.removeChild('b')
	store.insertChild(0, 'branch', item('new'))
	history.undo()

	store.apply([
		{type: 'insert', id: 0, path: ['children'], value: item('new', [item('d')]), position: -1},
	], {origin: 'remote'})

	expect(history.canRedo()).toBe(false)
	history.undo()
	expect(store.getMust('c').data.text).toBe('c')
	expect(history.canUndo()).toBe(false)
	expect(store.getParentId('d')).toBe('new')
})

test('rollback preserves nested views and subscriptions across a failed transaction', () => {
	let store = documentStore()
	let view = store.observe(store.getMust('a'))
	let data = view.data
	let watcher = {iid: 42, willUpdate: vi.fn(), update: vi.fn()}
	runTracked(watcher, () => view.data.text)

	expect(() => store.transaction(() => {
		store.set('a', ['data'], {...data, text: 'temporary', tags: []})
		store.removeChild('missing')
	})).toThrow()

	expect(view.data).toBe(data)
	expect(watcher.willUpdate).not.toHaveBeenCalled()
	data.text = 'new'
	expect(view.data.text).toBe('new')
	expect(watcher.willUpdate).toHaveBeenCalledTimes(1)
	untrack(watcher)
})

test('tail inserts preserve siblings and roll back after later moves', () => {
	let store = documentStore()
	let children = store.getChildren(0, 'branch')
	let before = children.slice()
	let transaction = store.beginTransaction()
	store.insertChild(0, 'branch', item('new', [item('nested')]))
	store.moveChild('new', 'a', 0)
	store.insertChild(0, 'branch', item('last'))
	transaction.rollback()

	expect(store.getChildren(0, 'branch')).toBe(children)
	expect(children).toEqual(before)
	expect(store.has('nested')).toBe(false)
	expect(store.has('last')).toBe(false)
})

test('remote insertion supersedes an inverse that creates an empty collection', () => {
	let store = documentStore()
	store.set('c', ['children'], [])
	let history = new DataHistory(store)
	store.delete('c', ['children'])
	store.apply([
		{type: 'insert', id: 'c', path: ['children'], value: item('remote'), position: -1},
	], {origin: 'remote'})
	expect(history.canUndo()).toBe(false)
})

test('a remote reparent skips cyclic undo without blocking older edits', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	store.set(0, ['data', 'text'], 'edited')
	store.moveChild('b', '0')
	store.transaction(() => store.moveChild('a', 'd'), {origin: 'remote'})

	history.undo()
	expect(store.getMust(0).data.text).toBe('0')
	expect(store.getParentId('a')).toBe('d')
	expect(store.getParentId('b')).toBe('0')
	expect(history.canUndo()).toBe(false)
})

test('a remote reparent skips cyclic redo', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	store.moveChild('b', '0')
	history.undo()
	store.transaction(() => store.moveChild('0', 'b'), {origin: 'remote'})

	expect(history.canRedo()).toBe(false)
})

test('checks cycles in replay order when a later move is undone first', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	store.moveChild('b', '0')
	store.moveChild('a', 'b')
	store.transaction(() => store.moveChild('c', 0), {origin: 'remote'})

	history.undo()
	history.undo()
	expect(store.getParentId('b')).toBe('a')
	expect(store.getParentId('c')).toBe(0)
})

test('history follows commit order when an earlier change listener edits the same field', () => {
	let store = documentStore()
	let path = ['data', 'text']
	let off = store.onChange(() => {
		off()
		store.set(0, path, 'second')
	})
	let history = new DataHistory(store)

	store.set(0, path, 'first')
	history.undo()
	expect(store.getMust(0).data.text).toBe('first')
	history.undo()
	expect(store.getMust(0).data.text).toBe('0')
	history.redo()
	history.redo()
	expect(store.getMust(0).data.text).toBe('second')
})

test('a new edit from an undo listener replaces the redo branch', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	let path = ['data', 'text']
	store.set(0, path, 'first')

	let off = store.onChange(() => {
		off()
		store.set(0, path, 'replacement')
	})
	history.undo()
	expect(history.canRedo()).toBe(false)
	history.undo()
	expect(store.getMust(0).data.text).toBe('0')
	expect(history.canUndo()).toBe(false)
})

test('remote edits protect shared ancestors once, regardless of patch order', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	store.insertChild(0, 'branch', item('parent', [item('first'), item('second')]))
	let parent = vi.spyOn(store, 'getParentId')

	store.apply(['second', 'parent', 'first'].map(id => ({
		type: 'set', id, path: ['data', 'text'], after: 'remote',
	})), {origin: 'remote'})

	expect(parent).toHaveBeenCalledTimes(4)
	expect(history.canUndo()).toBe(false)
})

test('undo consumes a merged edit that returned to its initial value', () => {
	let store = documentStore()
	let history = new DataHistory(store)
	for (let text of ['edited', '0']) {
		store.transaction(() => store.set(0, ['data', 'text'], text), {mergeKey: 'typing'})
	}

	history.undo()
	expect(history.canUndo()).toBe(false)
	expect(history.canRedo()).toBe(false)
})

	test('a remotely protected insertion cannot block an older undo or redo', () => {
		for (let redo of [false, true]) {
			let store = documentStore()
			if (redo) {
				store.insertChild('a', 'branch', item('extra'))
			}

			let history = new DataHistory(store)
			let edit = () => store.set(0, ['data', 'text'], 'edited')
			if (redo) {
				store.removeChild('extra')
			}
			else {
				edit()
			}

			store.apply([{type: 'order', id: 'a', path: ['children'], after: [{id: 'c'}, {id: 'b'}]}])
			if (redo) {
				edit()
				history.undo()
				history.undo()
				history.undo()
			}
			else {
				store.insertChild('a', 'branch', item('extra'))
			}

			store.transaction(() => store.set('extra', ['data', 'text'], 'remote'), {origin: 'remote'})
			if (redo) {
				history.redo()
			}
			else {
				history.undo()
			}

			expect(store.getMust(0).data.text).toBe(redo ? 'edited' : '0')
			expect(store.getMust('extra').data.text).toBe('remote')
		}
	})

	test('a remote move preserves order history for another collection on the same owner', () => {
		let store = documentStore()
		store.insertChild(0, 'summary', item('second'))
		let history = new DataHistory(store)
		store.apply([{type: 'order', id: 0, path: ['summaries'], after: [{id: 'second'}, {id: 's'}]}])
		store.transaction(() => store.moveChild('0', 'a'), {origin: 'remote'})

		history.undo()
		expect(ids(store.getMust(0).summaries!)).toEqual(['s', 'second'])
		expect(store.getParentId('0')).toBe('a')
	})

test('remote moves discard dependent orders without blocking unrelated undo or redo', () => {
	for (let redo of [false, true]) {
		let store = documentStore()
		if (redo) {
			store.moveChild('c', '0')
		}

		let history = new DataHistory(store)
		if (redo) {
			store.moveChild('c', 'a')
		}
		else {
			store.set(0, ['data', 'text'], 'edited')
		}

		store.apply([{type: 'order', id: 'a', path: ['children'], after: [{id: 'c'}, {id: 'b'}]}])
		if (redo) {
			store.set(0, ['data', 'text'], 'edited')
			history.undo()
			history.undo()
			history.undo()
		}
		else {
			store.moveChild('c', '0')
		}

		store.transaction(() => store.moveChild('c', 'b'), {origin: 'remote'})
		if (redo) {
			history.redo()
		}
		else {
			history.undo()
		}

		expect(store.getMust(0).data.text).toBe(redo ? 'edited' : '0')
		expect(store.getParentId('c')).toBe('b')
	}
})
