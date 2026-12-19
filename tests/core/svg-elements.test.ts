import './setup'
import {describe, expect, test, vi} from 'vitest'
import {Matrix, SourceUtils} from 'ff-kit'
import {Arc, Circle, CubicBezier, Ellipse, EllipticalArc, Image, Line, PaintScene, Polygon, Polyline, QuadraticBezier, Rect, RichText, Text} from 'lupos.paint'
import {createTarget} from './svg-host'


describe('SVG graphics', () => {
	test('normalizes native geometry and shares curve serialization with shapes', async () => {
		let target = createTarget()
		let scene = new PaintScene(target)
		let rect = new Rect(24, 10)
		rect.rx = 12
		rect.fill = null
		rect.stroke = 'teal'
		rect.strokeWidth = 2
		rect.strokeDashArray = [2, 4]
		rect.strokeDashOffset = 1
		rect.strokeLineJoin = 'round'
		rect.strokeLineCap = 'square'
		rect.strokeOpacity = 0.7
		let circle = new Circle(5)
		circle.cx = 8
		circle.cy = 9
		let ellipse = new Ellipse(8, 4)
		ellipse.xAxisAngle = Math.PI / 3
		let points = [{x: 0, y: 0}, {x: 10, y: 0}, {x: 10, y: 6}]
		let curves = [
			ellipse,
			new Line(0, 0, 10, 5),
			new Polyline(points),
			new Polygon(points),
			new Arc(5, 0, 0, 5, 5, 0, 1),
			new EllipticalArc(0, 0, 0, 12, 2, 1, Math.PI / 2, 0, 1),
			new QuadraticBezier(0, 0, 10, 0, 5, 10),
			new CubicBezier(0, 0, 10, 0, 0, 8, 10, 8),
		]
		scene.root.append(rect, circle, ...curves)
		await scene.untilRendered()

		let el = target.getElement(rect)!
		expect(el.getAttribute('rx')).toBe('12')
		expect(el.getAttribute('ry')).toBe('5')
		expect(el.getAttribute('fill')).toBe('none')
		expect(el.getAttribute('stroke')).toBe('teal')
		expect(el.getAttribute('stroke-dasharray')).toBe('2 4')
		expect(el.getAttribute('stroke-linecap')).toBe('square')
		expect(el.getAttribute('stroke-linejoin')).toBe('round')
		expect(el.getAttribute('stroke-opacity')).toBe('0.7')
		expect(target.getElement(circle)?.getAttribute('cx')).toBe('8')
		expect(target.getElement(circle)?.getAttribute('cy')).toBe('9')
		expect(target.getElement(circle)?.getAttribute('r')).toBe('5')
		for (let node of curves) {
			expect(target.getElement(node)?.getAttribute('d')).toBe(node.getPath()?.toSVGPathD())
		}

		rect.rx = 0
		rect.strokeDashArray = []
		rect.strokeDashOffset = 0
		rect.stroke = null
		await scene.untilRendered()
		expect(el.hasAttribute('rx')).toBe(false)
		expect(el.hasAttribute('stroke-dasharray')).toBe(false)
		expect(el.hasAttribute('stroke-dashoffset')).toBe(false)
		expect(el.getAttribute('stroke')).toBe('none')
		scene.dispose()
	})

	test('tapered outlines respect effective scale and skip translation-only changes', async () => {
		let target = createTarget()
		let scene = new PaintScene(target)
		let curve = new QuadraticBezier(0, 0, 10, 0, 5, 10)
		curve.stroke = 'gold'
		curve.strokeOpacity = 0.4
		curve.transform = Matrix.i().scale(2)
		curve.reshape = {gradientStroking: {startWidth: 3, endWidth: 1}}
		scene.mount(curve)
		await scene.untilRendered()
		let el = target.getElement(curve)!
		expect(el.getAttribute('fill')).toBe('gold')
		expect(el.getAttribute('fill-opacity')).toBe('0.4')
		expect(el.getAttribute('stroke')).toBe('none')
		expect(el.getAttribute('d')).toBe(curve.getRenderPath(2)?.toSVGPathD())
		let sample = vi.spyOn(curve, 'getRenderPath')
		target.viewport.transform = Matrix.i().translate(20, 30)
		await scene.untilRendered()
		expect(sample).not.toHaveBeenCalled()
		target.viewport.transform = Matrix.i().scale(3)
		await scene.untilRendered()
		expect(sample).toHaveBeenCalledWith(6)
		curve.reshape = null
		await scene.untilRendered()
		expect(el.getAttribute('stroke')).toBe('gold')
		expect(el.getAttribute('d')).toBe(curve.getPath()?.toSVGPathD())
		scene.dispose()
	})

	test('reuses spans, measured baselines and rich text overrides across color and wrap changes', async () => {
		let target = createTarget()
		let scene = new PaintScene(target)
		let rich = new RichText('<span style="font-size:10px">a</span><span style="font-size:20px;color:red">b</span>')
		let text = new Text('one two')
		let measure = vi.fn((text: string) => ({width: text.length * 5}))
		rich.measurer = text.measurer = measure
		text.width = 20
		scene.root.append(text, rich)
		await scene.untilRendered()
		let el = target.getElement(text)!
		let spans = target.getElement(rich)!.querySelector('text')!.children
		let first = el.children[0]
		expect(el.children.length).toBe(2)
		expect(el.children[1].getAttribute('y')).toBe(String(text.lines[1].y))
		expect(spans[1].getAttribute('font-size')).toBe('20')
		expect(spans[1].getAttribute('x')).toBe(String(rich.lines[0].runs[1].x))
		measure.mockClear()
		rich.color = text.color = 'blue'
		await scene.untilRendered()
		expect(measure).not.toHaveBeenCalled()
		expect(spans[0].getAttribute('fill')).toBe('blue')
		expect(spans[1].getAttribute('fill')).toBe('red')
		expect(first.getAttribute('fill')).toBe('blue')
		rich.html = '<u><s style="background-color:yellow">A</s></u>'
		await scene.untilRendered()
		expect(spans[0].getAttribute('text-decoration')).toBe('underline line-through')
		expect(target.getElement(rich)!.querySelector('rect')!.getAttribute('fill')).toBe('yellow')
		rich.html = 'plain'
		await scene.untilRendered()
		expect(spans[0].hasAttribute('text-decoration')).toBe(false)
		expect(target.getElement(rich)!.querySelector('rect')).toBeNull()

		text.width = 50
		await scene.untilRendered()
		expect(text.lines.length).toBe(1)
		expect(el.children.length).toBe(text.lines[0].runs.length)
		expect(el.firstElementChild === first).toBe(true)
		expect(el.textContent).toBe('one two')
		text.text = 'one'
		await scene.untilRendered()
		expect(el.children.length).toBe(1)
		expect(el.firstElementChild === first).toBe(true)
		scene.dispose()
	})

	test('switches placeholders and image fitting, and embeds each external URL once', async () => {
		let target = createTarget()
		let scene = new PaintScene(target)
		let pending = Promise.withResolvers<HTMLImageElement>()
		let load = vi.fn(() => pending.promise)
		let image = new Image('photo', 12, 18, load)
		let other = new Image('photo', 20, 20, load)
		image.placeholder = 'silver'
		image.fit = 'contain'
		scene.root.append(image, other)
		await scene.untilRendered()
		let [placeholder, bitmap] = target.getElement(image)!.children
		expect(placeholder.getAttribute('fill')).toBe('silver')
		expect(bitmap.getAttribute('display')).toBe('none')
		pending.resolve({naturalWidth: 20, naturalHeight: 10, src: 'photo'} as HTMLImageElement)
		await image.untilLoaded()
		await scene.untilRendered()
		expect(placeholder.getAttribute('display')).toBe('none')
		expect(bitmap.getAttribute('href')).toBe('photo')
		expect(bitmap.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet')
		image.fit = 'cover'
		await scene.untilRendered()
		expect(bitmap.getAttribute('preserveAspectRatio')).toBe('xMidYMid slice')
		image.fit = 'fill'
		await scene.untilRendered()
		expect(bitmap.getAttribute('preserveAspectRatio')).toBe('none')
		let embed = vi.spyOn(SourceUtils, 'loadAsDataURI').mockResolvedValue('data:image/png;base64,YQ==')
		try {
			let svg = await target.exportSVG({embedImages: true})
			expect(embed).toHaveBeenCalledTimes(1)
			expect(svg.querySelector('image')?.getAttribute('href')).toMatch(/^data:/)
			expect(bitmap.getAttribute('href')).toBe('photo')
		}
		finally {
			embed.mockRestore()
			scene.dispose()
		}
	})
})
