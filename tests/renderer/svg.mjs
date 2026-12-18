import {Box, Matrix} from 'ff-kit'
import {
	Arc, ClipPath, CurvePathGroup, Ellipse, Image as PaintImage, Line, LinearGradient,
	Mask, PaintGroup, PaintScene, Path, Pattern, Rect, RichText, SVGRenderer, Text, Transition, fade, fly, pathGrow,
} from 'lupos.paint'


/** Fail with the affected SVG behavior for the Node test runner. */
function check(value, message) {
	if (!value) {
		throw new Error(message)
	}
}


/** Draw a fixed scene in two SVG hosts and rasterize the exported document in the browser. */
async function testSVG() {
	let main = new SVGRenderer()
	let preview = new SVGRenderer()
	let scene = new PaintScene(main, preview)
	for (let target of [main, preview]) {
		target.el.setAttribute('width', '180')
		target.el.setAttribute('height', '100')
		document.body.append(target.el)
	}

	let group = new PaintGroup()
	group.opacity = 0.5
	let overlapping = new Rect(16, 16, 'red')
	overlapping.transform = Matrix.i().translate(8, 0)
	group.append(new Rect(16, 16, 'red'), overlapping)
	scene.mount(group)

	let gradient = new LinearGradient([{offset: 0, color: 'red'}, {offset: 1, color: 'blue'}])
	gradient.x2 = 20
	let rounded = new Rect(20, 20, gradient)
	rounded.rx = 8
	place(rounded, 30, 0)

	let tile = new Pattern(new Rect(4, 10, 'white'))
	tile.width = 8
	tile.height = 10
	let masked = new Rect(24, 20, 'lime')
	masked.mask = new Mask(new Rect(24, 20, tile))
	masked.clipPath = new ClipPath(new Rect(20, 10).getPath())
	place(masked, 60, 0)

	let ellipse = new Ellipse(12, 5, 'blue')
	ellipse.xAxisAngle = Math.PI / 2
	place(ellipse, 100, 14)
	let line = new Line(0, 0, 28, 0, 'red')
	line.reshape = {gradientStroking: {startWidth: 12, endWidth: 2}}
	place(line, 120, 12)

	let arc = new Arc(0, 10, 20, 10, 10, 0, 1)
	arc.stroke = 'blue'
	arc.strokeWidth = 3
	place(arc, 0, 32)
	let compound = new Path(CurvePathGroup.fromCurvePaths([
		new Rect(10, 10).getPath(),
		new Rect(18, 18).getPath(),
	]), 'red')
	compound.fillRule = 'evenodd'
	place(compound, 30, 30)

	let rich = new RichText([{text: 'Hi ', fontSize: 10}, {text: 'SVG', fontSize: 16, color: 'blue'}])
	rich.fontFamily = 'monospace'
	place(rich, 0, 60)
	let text = new Text('Wrapped text on several lines')
	text.fontFamily = 'monospace'
	text.fontSize = 12
	text.width = 60
	text.maxLines = 2
	place(text, 82, 50)

	let bitmap = document.createElement('canvas')
	bitmap.width = 20
	bitmap.height = 10
	let source = bitmap.getContext('2d')
	source.fillStyle = 'lime'
	source.fillRect(0, 0, 20, 10)
	let image = new PaintImage(bitmap.toDataURL(), 20, 20)
	image.fit = 'contain'
	place(image, 60, 28)
	let cover = new PaintImage(image.src, 20, 20)
	cover.fit = 'cover'
	place(cover, 90, 28)

	check(await image.untilLoaded(), 'Browser image decoding failed')
	await scene.untilRendered()
	check(main.getElement(rounded).getAttribute('fill') !== preview.getElement(rounded).getAttribute('fill'), 'Gradient ID conflict')
	check(main.getElement(arc).getTotalLength() > 30, 'Arc length')
	check(main.getElement(ellipse).getBBox().height > 23, 'Rotated ellipse')
	check(main.getElement(rich).getBBox().width > 30, 'Mixed font advances')
	check(text.lines.length === 2 && main.getElement(text).textContent.endsWith('…'), 'Wrapped ellipsis')
	for (let span of main.getElement(rich).children) {
		check(Number(span.getAttribute('y')) === rich.lines[0].y, 'Mixed font baseline')
	}

	let xml = await main.exportString({bounds: new Box(0, 0, 180, 100), embedImages: true})
	let parsed = new DOMParser().parseFromString(xml, 'image/svg+xml')
	check(!parsed.querySelector('parsererror'), 'Invalid standalone SVG')
	let snapshot = new Image()
	snapshot.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml)
	await snapshot.decode()
	let canvas = document.createElement('canvas')
	canvas.width = 180
	canvas.height = 100
	let ctx = canvas.getContext('2d')
	ctx.drawImage(snapshot, 0, 0)

	pixel(10, 8, [255, 0, 0, 128], 'Composited opacity')
	pixel(30, 0, [0, 0, 0, 0], 'Rounded corner')
	pixel(32, 10, [223, 0, 32, 255], 'Local gradient')
	pixel(61, 3, [0, 255, 0, 255], 'Pattern inside mask')
	pixel(66, 3, [0, 0, 0, 0], 'Empty part of tile')
	pixel(61, 15, [0, 0, 0, 0], 'Clip path')
	pixel(100, 5, [0, 0, 255, 255], 'Ellipse rotation')
	pixel(122, 15, [255, 0, 0, 255], 'Wide stroke end')
	pixel(146, 15, [0, 0, 0, 0], 'Thin stroke end')
	pixel(32, 32, [0, 0, 0, 0], 'Even-odd intersection')
	pixel(43, 43, [255, 0, 0, 255], 'Compound path')
	pixel(70, 30, [0, 0, 0, 0], 'Contained image margin')
	pixel(70, 38, [0, 255, 0, 255], 'Embedded image')
	pixel(100, 30, [0, 255, 0, 255], 'Covered image')
	scene.dispose()

	/** Place a primitive in the snapshot grid. */
	function place(node, x, y) {
		node.transform = Matrix.i().translate(x, y)
		scene.mount(node)
	}

	/** Check interior samples with tolerance for channel rounding. */
	function pixel(x, y, expected, label) {
		let actual = ctx.getImageData(x, y, 1, 1).data
		check(expected.every((value, i) => Math.abs(value - actual[i]) <= 3), label + ' got ' + actual.join(','))
	}
}


/** A shared manual clock must update live SVG targets and the detached export identically. */
async function testTransitions() {
	let main = new SVGRenderer()
	let preview = new SVGRenderer()
	let scene = new PaintScene(main, preview)
	scene.transitions.manual = true
	let line = new Line(0, 0, 100, 0)
	let group = new PaintGroup()
	group.opacity = 0.5
	group.append(line)
	scene.mount(group)

	let timing = {duration: 100, easing: 'linear'}
	new Transition(line).enter([fade(timing), fly({...timing, x: 20}), pathGrow(timing)])
	await scene.untilRendered()
	check(line.worldOpacity === 0, 'The first presentation should include the hidden frame')
	scene.transitions.advance(50)
	await scene.untilRendered()

	for (let svg of [main.el, preview.el, await main.exportSVG()]) {
		let path = svg.querySelector('path')
		check(path?.getAttribute('opacity') === '0.5', 'Write local opacity only')
		check(path.getAttribute('transform') === line.worldTransform.toString(), 'Write the placed effect transform')
		check(path.getAttribute('d') === line.renderPath.toSVGPathD(), 'Write the revealed centerline')
	}
	check(line.worldOpacity === 0.25, 'Inherit group alpha exactly once')
	scene.transitions.advance(50)
	await scene.transitions.untilEnd()
	let path = main.el.querySelector('path')
	check(!path.hasAttribute('opacity') && !path.hasAttribute('transform'), 'Release temporary SVG properties')
	check(path.getAttribute('d') === line.getPath().toSVGPathD(), 'Restore full geometry')
	scene.dispose()
}


/** Hold the last SVG and its viewport until all changes can be applied together. */
async function testDeferredMinimap() {
	let main = new SVGRenderer()
	let minimap = new SVGRenderer()
	let scene = new PaintScene(main)
	scene.addRenderer(minimap, {deferDuringTransitions: true})
	scene.transitions.manual = true
	let rect = new Rect(10, 10, 'red')
	let removed = new Rect(20, 20)
	scene.root.append(rect, removed)
	await scene.untilRendered()
	let previous = minimap.el.innerHTML
	let original = minimap.getElement(rect)

	new Transition(rect).enter(fade({duration: 100, easing: 'linear'}))
	await scene.untilRendered()
	scene.transitions.advance(50)
	rect.fill = 'blue'
	removed.remove()
	minimap.viewport.transform = Matrix.i().scale(0.25)
	await scene.untilRendered()
	check(main.getElement(rect).getAttribute('opacity') === '0.5', 'Main SVG should animate')
	check(!main.getElement(removed), 'Main SVG should release removed nodes immediately')
	check(minimap.el.innerHTML === previous, 'The minimap should keep its last SVG and viewport')

	scene.transitions.advance(50)
	await scene.transitions.untilEnd()
	check(original === minimap.getElement(rect), 'Reuse the original minimap element')
	check(original.getAttribute('fill') === 'blue', 'Apply accumulated styles')
	check(!original.hasAttribute('opacity'), 'Show the final opacity')
	check(!minimap.getElement(removed), 'Remove departed graphics from the minimap')
	check(minimap.el.querySelector('g').getAttribute('transform') === minimap.viewport.transform.toString(),
		'Apply the deferred viewport')
	scene.dispose()
}


await testSVG()
await testTransitions()
await testDeferredMinimap()
