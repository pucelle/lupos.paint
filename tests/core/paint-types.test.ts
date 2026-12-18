import './setup'
import {describe, expect, test} from 'vitest'
import {
	Arc, Circle, ClipPath, CubicBezier, Ellipse, EllipticalArc, Image, Line, LinearGradient,
	Mask, MemoryRenderer, PaintComment, PaintComponent, PaintElement, PaintElementFlags,
	PaintElementType, PaintGraphic, PaintGroup, PaintNode, PaintNodeType, PaintResource,
	PaintResourceFlags, PaintResourceType, PaintScene, Path, Pattern, Polygon, Polyline,
	QuadraticBezier, RadialGradient, Rect, RichText, Text,
} from 'lupos.paint'


describe('Paint element identity and inherited categories', () => {
	test('every built-in graphic has a distinct type and independent category bits', () => {
		let graphic = PaintElementFlags.Graphic
		let shape = graphic | PaintElementFlags.Shape
		let path = shape | PaintElementFlags.Path
		let text = graphic | PaintElementFlags.TextBlock
		let cases: [PaintElement, PaintElementType, PaintElementFlags][] = [
			[new Rect(), PaintElementType.Rect, shape],
			[new Circle(), PaintElementType.Circle, shape],
			[new Ellipse(), PaintElementType.Ellipse, shape],
			[new Path(), PaintElementType.Path, path],
			[new Line(), PaintElementType.Line, path],
			[new Polyline(), PaintElementType.Polyline, path],
			[new Polygon(), PaintElementType.Polygon, path],
			[new Arc(), PaintElementType.Arc, path],
			[new EllipticalArc(), PaintElementType.EllipticalArc, path],
			[new QuadraticBezier(), PaintElementType.QuadraticBezier, path],
			[new CubicBezier(), PaintElementType.CubicBezier, path],
			[new Text(), PaintElementType.Text, text],
			[new RichText(), PaintElementType.RichText, text],
			[new Image(), PaintElementType.Image, graphic],
		]

		expect(new Set(cases.map(([node]) => node.elementType)).size).toBe(cases.length)
		for (let [node, type, flags] of cases) {
			expect(node.nodeType).toBe(PaintNodeType.Element)
			expect(node.elementType).toBe(type)
			expect(node.elementFlags).toBe(flags)
			expect(node.isGraphic()).toBe(true)
			expect(node.isShape()).toBe(!!(flags & PaintElementFlags.Shape))
			expect(node.isPath()).toBe(flags === path)
			expect(node.isTextBlock()).toBe(flags === text)
			expect(node.isRect()).toBe(type === PaintElementType.Rect)
			expect(node.isCircle()).toBe(type === PaintElementType.Circle)
			expect(node.isEllipse()).toBe(type === PaintElementType.Ellipse)
			expect(node.isImage()).toBe(type === PaintElementType.Image)
			expect(Object.hasOwn(node, 'elementType')).toBe(false)
			expect(Object.hasOwn(node, 'elementFlags')).toBe(false)
		}
	})

	test('structural kinds stay independent and custom leaves inherit their nearest renderer type', async () => {

		/** A user-defined leaf with no built-in representation. */
		class Custom extends PaintGraphic {

			/** This test leaf has no intrinsic size. */
			protected override measure() {
				return null
			}
		}

		/** Use the built-in line renderer for a specialized connector. */
		class Connector extends Line {}

		/** Preserve native rectangle dispatch through a user subclass. */
		class Panel extends Rect {}

		let nodes: PaintNode[] = [new PaintComment(), new PaintGroup(), new PaintComponent()]
		for (let node of nodes) {
			expect(node.isGraphic()).toBe(false)
			expect(node.elementFlags).toBe(PaintElementFlags.None)
			if (node.isElement()) {
				expect(node.elementType).toBe(PaintElementType.None)
				expect(node.isShape()).toBe(false)
			}
		}

		let custom = new Custom()
		let line = new Connector()
		let panel = new Panel(10, 20)
		nodes.push(custom, line, panel)
		let graphics: PaintGraphic[] = nodes.filter(node => node.isGraphic())
		let paths: Path[] = graphics.filter(node => node.isPath())
		let rectangles: Rect[] = graphics.filter(node => node.isRect())
		expect(paths).toEqual([line])
		expect(rectangles).toEqual([panel])
		expect(line.elementType).toBe(PaintElementType.Line)
		expect(custom.elementType).toBe(PaintElementType.None)
		expect(custom.elementFlags).toBe(PaintElementFlags.Graphic)

		let renderer = new MemoryRenderer()
		let scene = new PaintScene(renderer)
		scene.root.append(...nodes)
		await scene.untilRendered()
		expect(renderer.items).toEqual([custom, line, panel])
		scene.dispose()
	})

	test('resource identity and categories are independent of element types', () => {

		/** A user-defined gradient with the same native representation. */
		class CustomGradient extends LinearGradient {}

		/** No built-in renderer has been assigned to this resource. */
		class CustomResource extends PaintResource {}

		let cases: [PaintResource, PaintResourceType, PaintResourceFlags][] = [
			[new CustomGradient(), PaintResourceType.LinearGradient, PaintResourceFlags.Gradient],
			[new RadialGradient(), PaintResourceType.RadialGradient, PaintResourceFlags.Gradient],
			[new Mask(), PaintResourceType.Mask, PaintResourceFlags.Content],
			[new Pattern(), PaintResourceType.Pattern, PaintResourceFlags.Content],
			[new ClipPath(), PaintResourceType.ClipPath, PaintResourceFlags.None],
			[new CustomResource(), PaintResourceType.None, PaintResourceFlags.None],
		]

		for (let [resource, type, flags] of cases) {
			expect(resource.resourceType).toBe(type)
			expect(resource.resourceFlags).toBe(flags)
			expect(resource.isGradient()).toBe(flags === PaintResourceFlags.Gradient)
			expect(resource.isLinearGradient()).toBe(type === PaintResourceType.LinearGradient)
			expect(resource.isRadialGradient()).toBe(type === PaintResourceType.RadialGradient)
			expect(resource.isMask()).toBe(type === PaintResourceType.Mask)
			expect(resource.isPattern()).toBe(type === PaintResourceType.Pattern)
			expect(resource.isClipPath()).toBe(type === PaintResourceType.ClipPath)
		}
	})
})
