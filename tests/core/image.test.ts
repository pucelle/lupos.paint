import './setup'
import {describe, expect, test, vi} from 'vitest'
import {Image, MemoryRenderer, PaintDirty, PaintScene} from '../../out/index.js'


/** A decoded source with the two dimensions used for layout. */
function bitmap(naturalWidth: number, naturalHeight: number) {
	return {naturalWidth, naturalHeight} as HTMLImageElement
}


describe('Image sources', () => {
	test('two targets and two consumers share a decoder and observe fitted bounds', async () => {
		let pending = Promise.withResolvers<HTMLImageElement>()
		let load = vi.fn(() => pending.promise)
		let image = new Image('photo', 40, null, load)
		let fixed = new Image('photo', 30, 30, load)
		let main = new MemoryRenderer()
		let preview = new MemoryRenderer()
		let scene = new PaintScene([main, preview])
		scene.root.append(image, fixed)
		await scene.untilRendered()
		expect(load).toHaveBeenCalledTimes(1)
		expect(image.placement).toBeNull()
		let measure = vi.spyOn(fixed, '$measure')
		pending.resolve(bitmap(100, 50))
		expect(await image.untilLoaded()).toBe(true)
		await scene.untilRendered()
		expect(image.source).toBe(fixed.source)
		expect(image.localBox).toEqual({x: 0, y: 0, width: 40, height: 20})
		expect(main.items).toEqual([image, fixed])
		expect(preview.frames).toHaveLength(2)
		expect(measure).not.toHaveBeenCalled()
		fixed.fit = 'contain'
		expect(fixed.dirty).toBe(PaintDirty.Style)
		expect(fixed.placement?.destination).toEqual({x: 0, y: 7.5, width: 30, height: 15})
		fixed.fit = 'cover'
		expect(fixed.placement?.source).toEqual({x: 25, y: 0, width: 50, height: 50})
		image.remove()
		scene.mount(image)
		await image.untilLoaded()
		expect(load).toHaveBeenCalledTimes(1)
		scene.dispose()
		expect(fixed.source).toBeNull()
	})

	test('a failed request cannot evict a retry or another loader for the same URL', async () => {
		let load = vi.fn(async () => bitmap(8, 4)).mockRejectedValueOnce(new Error('Failed'))
		let other = vi.fn(async () => bitmap(16, 8))
		let scene = new PaintScene()
		let first = new Image('photo', null, null, load)
		let separate = new Image('photo', null, null, other)
		scene.root.append(first, separate)
		expect(await first.untilLoaded()).toBe(false)
		expect(await separate.untilLoaded()).toBe(true)

		let retry = new Image('photo', null, null, load)
		scene.mount(retry)
		first.remove()
		let shared = new Image('photo', null, null, load)
		scene.mount(shared)
		expect(await shared.untilLoaded()).toBe(true)
		expect(shared.source).toBe(retry.source)
		expect(shared.naturalWidth).toBe(8)
		expect(separate.naturalWidth).toBe(16)
		expect(load).toHaveBeenCalledTimes(2)
		scene.dispose()
	})

	test('replacement, decode failure and disconnection cannot publish stale pixels', async () => {
		let first = Promise.withResolvers<HTMLImageElement>()
		let next = Promise.withResolvers<HTMLImageElement>()
		let late = Promise.withResolvers<HTMLImageElement>()
		let failure = new Error('Unable to decode')

		/** Simulate out-of-order responses and a rejected source. */
		let load = (url: string) => {
			if (url === 'bad') {
				return Promise.reject(failure)
			}

			return url === 'a' ? first.promise : url === 'b' ? next.promise : late.promise
		}

		let image = new Image('a', null, null, load)
		let loaded = vi.fn()
		let error = vi.fn()
		image.on('load', loaded)
		image.on('error', error)
		let scene = new PaintScene()
		scene.mount(image)
		let old = image.untilLoaded()
		image.src = 'b'
		expect(await old).toBe(false)
		next.resolve(bitmap(4, 6))
		expect(await image.untilLoaded()).toBe(true)
		first.resolve(bitmap(99, 99))
		await scene.untilRendered()
		expect(image.naturalWidth).toBe(4)
		expect(image.naturalHeight).toBe(6)
		expect(loaded).toHaveBeenCalledTimes(1)

		image.src = 'bad'
		expect(await image.untilLoaded()).toBe(false)
		expect(error).toHaveBeenCalledWith(failure)
		expect(image.error).toBe(failure)
		image.src = 'c'
		let last = image.untilLoaded()
		image.remove()
		expect(await last).toBe(false)
		late.resolve(bitmap(2, 8))
		await scene.untilRendered()
		expect(image.loaded).toBe(false)
		expect(image.source).toBeNull()
		scene.dispose()
	})
})
