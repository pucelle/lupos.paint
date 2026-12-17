import {Box, Matrix} from 'ff-kit'
import {
	Arc, ClipPath, CurvePathGroup, Ellipse, Image as PaintImage, Line, LinearGradient,
	Mask, PaintGroup, PaintScene, Path, Pattern, Rect, RichText, SVGRenderer, Text,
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


await testSVG()
