import './setup'
import {describe, expect, test, vi} from 'vitest'
import {ClipPath, LinearGradient, Mask, MemoryRenderer, PaintComponent, PaintDirty, PaintGroup, PaintResourceCache, PaintScene, Pattern, RadialGradient, Rect} from '../../out/index.js'


describe('Paint resources', () => {
	test('only live references are invalidated, including multiple references on one shape', async () => {
		let a = new PaintScene(new MemoryRenderer())
		let b = new PaintScene(new MemoryRenderer())
		let gradient = new LinearGradient()
		let stops = [{offset: 0, color: 'red'}, {offset: 1, color: 'blue'}]
		gradient.colorStops = stops
		stops[0].color = 'black'
		expect(gradient.colorStops[0].color).toBe('red')
		let left = new Rect(1, 2, gradient)
		let right = new Rect(3, 4, gradient)
		let quiet = new Rect(1, 1)
		left.stroke = gradient
		a.root.append(left, quiet)
		b.mount(right)
		await Promise.all([a.untilRendered(), b.untilRendered()])

		left.fill = null
		await a.untilRendered()
		gradient.x2 = 20
		expect(left.dirty).toBe(PaintDirty.Style)
		expect(right.dirty).toBe(PaintDirty.Style)
		expect(quiet.dirty).toBe(PaintDirty.None)
		await Promise.all([a.untilRendered(), b.untilRendered()])
		left.stroke = new RadialGradient()
		right.remove()
		await Promise.all([a.untilRendered(), b.untilRendered()])
		gradient.y1 = 10
		expect(a.dirtyNodes.size).toBe(0)
		expect(b.dirtyNodes.size).toBe(0)
		b.mount(right)
		await b.untilRendered()
		gradient.x2 = 20
		expect(right.dirty).toBe(PaintDirty.None)
		gradient.x2 = 30
		expect(right.dirty).toBe(PaintDirty.Style)
		a.dispose()
		b.dispose()
	})

	test('renderer caches own native handles independently and release stale revisions', () => {
		let clip = new ClipPath(new Rect(4, 5).getPath())
		let release = vi.fn()
		let main = new PaintResourceCache<object>(release)
		let preview = new PaintResourceCache<object>()
		let create = vi.fn(() => ({}))
		let handle = main.get(clip, create)
		expect(main.get(clip, create)).toBe(handle)
		expect(preview.get(clip, create)).not.toBe(handle)
		clip.fillRule = 'evenodd'
		expect(main.get(clip, create)).not.toBe(handle)
		expect(create).toHaveBeenCalledTimes(3)
		expect(release).toHaveBeenCalledWith(handle)
		main.clear()
		main.clear()
		expect(release).toHaveBeenCalledTimes(2)
	})

	test('nested content settles before both targets and disconnects on last release', async () => {
		let tile = new Rect(2, 3)
		let pattern = new Pattern(tile)
		let glyph = new Rect(10, 20, pattern)
		let mask = new Mask(glyph)
		let group = new PaintGroup()
		let rect = new Rect(6, 7)
		let other = new Rect(1, 2)
		group.append(rect, other)
		group.mask = mask
		other.mask = mask
		let widths: number[] = []
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer, {
			render() {
				widths.push(pattern.content.localBox!.width)
			},
			clear() {},
		})

		expect(tile.connected).toBe(false)
		scene.mount(group)
		await scene.untilRendered()
		expect(renderer.items).toEqual([rect, other])
		expect(group.localBox?.width).toBe(6)
		expect(tile.connected).toBe(true)
		let measure = vi.spyOn(group, '$measure')
		tile.width = 9
		await scene.untilRendered()
		expect(widths).toEqual([2, 9])
		expect(renderer.frames).toHaveLength(2)
		expect(measure).not.toHaveBeenCalled()
		group.mask = null
		expect(tile.connected).toBe(true)
		other.mask = null
		expect(tile.connected).toBe(false)
		expect(tile.parent).toBe(pattern.content)
		scene.dispose()
	})

	test('clip paths, tile settings and nested components update consuming elements', async () => {
		let tile = new Rect(3, 2)

		/** A component can supply a pattern tile without adding a visible item. */
		class Tile extends PaintComponent {

			/** Retain the same rectangle between connections. */
			protected override render() {
				return tile
			}
		}

		let resource = new Pattern(new Tile())
		let clip = new ClipPath()
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		let rect = new Rect(6, 7, resource)
		rect.clipPath = clip
		scene.mount(rect)
		await scene.untilRendered()
		expect(resource.content.localBox?.width).toBe(3)
		expect(renderer.items).toEqual([rect])
		clip.path = rect.getPath()
		expect(rect.dirty).toBe(PaintDirty.Style)
		await scene.untilRendered()
		resource.width = 5
		resource.height = 8
		expect(rect.dirty).toBe(PaintDirty.Style)
		await scene.untilRendered()
		expect(renderer.frames).toHaveLength(3)
		scene.dispose()
		expect(tile.connected).toBe(false)
	})

	test('nested render errors reject the consuming frame and can recover', async () => {
		let fail = true
		let tile = new Rect(3, 5)

		/** Fail the first render inside the pattern's private scene. */
		class Tile extends PaintComponent {

			/** A later successful update must wake the consumer again. */
			protected override render() {
				if (fail) {
					throw new Error('Broken tile')
				}

				return tile
			}
		}

		let component = new Tile()
		let pattern = new Pattern(component)
		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		scene.mount(new Rect(10, 10, pattern))
		await expect(scene.untilRendered()).rejects.toThrow('Broken tile')
		expect(renderer.frames).toHaveLength(0)

		fail = false
		component.willUpdate()
		await scene.untilRendered()
		expect(pattern.content.localBox?.width).toBe(3)
		expect(renderer.frames).toHaveLength(1)
		scene.dispose()
	})

	test('cycles are rejected before assignment and before subtree moves', () => {
		let tile = new Rect()
		let pattern = new Pattern(tile)
		let mask = new Mask()
		let group = new PaintGroup()
		let nested = new Rect(1, 2, pattern)
		group.append(nested)
		tile.mask = mask
		expect(() => { tile.fill = pattern }).toThrow('Cyclic')
		expect(tile.fill).toBe('black')
		expect(() => mask.content.append(group)).toThrow('Cyclic')
		expect(group.parent).toBeNull()
		expect(() => group.append(mask.content)).toThrow('Resource content')
		tile.mask = null
		mask.content.append(group)
		expect(() => { tile.mask = mask }).toThrow('Cyclic')
		expect(tile.mask).toBeNull()
	})
})
