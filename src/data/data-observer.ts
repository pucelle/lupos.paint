import {trackGetOne} from 'lupos'
import {WeakTwoWayMap, type JSONPatchPath} from 'ff-kit'
import type {DataModifier} from './data-modifier'
import type {DataId} from './types'


/** Array methods which write through their receiver. */
const MUTATORS = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'copyWithin', 'fill'])


/** Proxy a data item, to observe all it's direct object edits, and convert to recorded edits. */
export class DataObserver<D extends object, T extends string, I extends DataId> {

	/** The mapping between raw objects and live proxies used to unwrap assigned values. */
	private views = new WeakTwoWayMap<object, object>()

	/** Document owning all views. */
	private modifier: DataModifier<D, T, I> | null

	constructor(modifier: DataModifier<D, T, I>) {
		this.modifier = modifier
	}

	/** Invalidate outstanding proxies on document replacement. */
	dispose() {
		this.modifier = null
		this.views.clear()
	}

	/** Start observation at a registered tree node. */
	observe(item: D): D {
		let id = this.modifier!.idOf(item)
		let resolve = (): JSONPatchPath => {
			if (this.modifier?.get(id) !== item) {
				throw new Error('Detached data view')
			}
			return []
		}

		resolve()
		return this.view(item, id, resolve, true)
	}

	/** Resolve paths at write time because array members can move. */
	private view(target: any, id: I, resolve: () => JSONPatchPath, root = false, structural = false): any {
		let cached = this.views.getByLeft(target)
		if (cached) {
			return cached
		}

		let array = Array.isArray(target)

		let proxy: any = new Proxy(target, {
			get: (object, key) => {
				let value = Reflect.get(object, key)
				if (typeof key !== 'string') {
					return value
				}

				trackGetOne(object, array ? '' : key)

				if (!array && !Object.hasOwn(object, key)) {
					return value
				}

				if (array && MUTATORS.has(key)) {
					return (...args: any[]) => {
						this.assertWritable(structural)
						return this.mutate(id, resolve(), object, proxy, key, args)
					}
				}

				if (!value || typeof value !== 'object'
					|| !Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) {
					return value
				}

				if (structural) {
					return this.observe(value)
				}

				return this.view(value, id, () => {
					let path = resolve()

					if (array) {
						let index = object.indexOf(value)
						if (index >= 0) {
							let member = typeof value.id === 'string' || typeof value.id === 'number'
								? {id: value.id}
								: {index}
							return [...path, member]
						}
					}
					else if (object[key] === value) {
						return [...path, key]
					}

					throw new Error('Detached data view')
				}, false, root && this.modifier!.$isChildKey(key))
			},

			set: (object, key, value) => {
				this.assertWritable(structural)

				let path = resolve()
				let raw = this.views.getByRight(value) ?? value

				if (!array && typeof key === 'string' && root && this.modifier!.$isChildKey(key)) {
					throw new Error('Use explicit child operations')
				}

				if (array && key === 'length') {
					if (!Number.isInteger(value) || value < 0 || value > object.length) {
						throw new RangeError('Sparse arrays are unsupported')
					}
					this.modifier!.splice(id, path, value, object.length - value)
				}
				else if (array) {
					let index = arrayIndex(key, object.length)
					this.modifier!.splice(id, path, index, Number(index < object.length), [raw])
				}
				else {
					this.modifier!.set(id, [...path, String(key)], raw)
				}

				return true
			},

			deleteProperty: (object, key) => {
				this.assertWritable(structural)

				if (root && typeof key === 'string' && this.modifier!.$isChildKey(key)) {
					throw new Error('Use explicit child operations')
				}

				if (Object.hasOwn(object, key)) {
					let path = resolve()
					if (array) {
						this.modifier!.splice(id, path, arrayIndex(key, object.length - 1), 1)
					}
					else {
						this.modifier!.delete(id, [...path, String(key)])
					}
				}

				return true
			},

			defineProperty: () => false,
			setPrototypeOf: () => false,
			preventExtensions: () => false,
		})

		this.views.set(target, proxy)
		return proxy
	}

	/** Structural arrays expose observed children but require explicit tree edits. */
	private assertWritable(structural: boolean) {
		if (structural || !this.modifier) {
			throw new Error('Use a live view and explicit child operations')
		}
	}

	/** Normalize native mutations into one minimal contiguous replacement. */
	private mutate(id: I, path: JSONPatchPath, array: any[], proxy: any[], method: string, args: any[]): any {
		let length = array.length
		if (method === 'pop' || method === 'shift') {
			if (!length) {
				return undefined
			}

			let index = method === 'pop' ? length - 1 : 0
			let value = array[index]
			this.modifier!.splice(id, path, index, 1)

			return value
		}

		let values = args.map(arg => this.views.getByRight(arg) ?? arg)

		if (method === 'push' || method === 'unshift') {
			if (values.length) {
				this.modifier!.splice(id, path, method === 'push' ? length : 0, 0, values)
			}

			return length + values.length
		}

		// Let the native array method resolve indices on a copy before comparing the result.
		let next = array.slice()
		let result = Reflect.apply(Reflect.get(Array.prototype, method), next, values)
		let start = 0
		let end = Math.min(next.length, array.length)

		while (start < end && Object.is(array[start], next[start])) {
			start++
		}

		let tail = 0

		while (tail < end - start && Object.is(array.at(-1 - tail), next.at(-1 - tail))) {
			tail++
		}

		if (start < end || array.length !== next.length) {
			this.modifier!.splice(id, path, start, array.length - start - tail, next.slice(start, next.length - tail))
		}
		
		return result === next ? proxy : result
	}
}


/** Reject sparse writes and non-index properties on JSON arrays. */
function arrayIndex(key: PropertyKey, max: number): number {
	let index = Number(key)
	if (!Number.isInteger(index) || index < 0 || index > max || String(index) !== key) {
		throw new RangeError('Invalid array index')
	}
	return index
}
