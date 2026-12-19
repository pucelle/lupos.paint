import {Box, Matrix} from 'ff-kit'
import {
	Arc, CanvasRenderer, ClipPath, CurvePathGroup, Ellipse, Image as PaintImage, Line, LinearGradient,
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
	let raster = new CanvasRenderer(undefined, {width: 180, height: 100, pixelRatio: 1})
	let scene = new PaintScene(main, preview, raster)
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

	let rich = new RichText('<span style="font-size:10px">Hi</span> <span style="font-size:16px;color:blue">SVG</span>')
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
	for (let span of main.getElement(rich).querySelectorAll('tspan')) {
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
		for (let [name, context] of [['SVG', ctx], ['Canvas', raster.el.getContext('2d')]]) {
			let actual = context.getImageData(x, y, 1, 1).data
			check(expected.every((value, i) => Math.abs(value - actual[i]) <= 3),
				name + ' ' + label + ' got ' + actual.join(','))
		}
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


/** A tiny synthetic TrueType face. The sole glyph X is a solid 1000 × 800 unit rectangle. */
const BLOCK_FONT = 'AAEAAAAKAIAAAwAgT1MvMmCrYGgAAACsAAAATmNtYXAADACLAAAA/AAAACxnbHlmJ1M1xAAAASgAAAAYaGVhZGL+RAUAAAFAAAAANmhoZWEHCgMjAAABeAAAACRobXR4B9AAAAAAAZwAAAAIbG9jYQAMAAAAAAGkAAAABm1heHAABAAFAAABrAAAACBuYW1lAjISgAAAAcwAAABKcG9zdAADAAAAAAIYAAAAIAAAA+gBkAAFAAACigJYAAAASwKKAlgAAAFeADIBLAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAABURVNUAEAAWABYAyD/OAAAAyAAyAAAAAAAAQADAAEAAAAMAAQAIAAAAAQABAABAAAAWP//AAAAWP///6kAAQAAAAAAAQAAAAAD6AMgAAMAADERIRED6AMg/OAAAQAAAAEAAK1IvIdfDzz1AAMD6AAAAAAAAAAAAAAAAAAAAAAAAAAAA+gDIAAAAAgAAgAAAAAAAAABAAADIP84AAAD6AAAAAAD6AABAAAAAAAAAAAAAAAAAAAAAgPoAAAD6AAAAAAAAAAMAAAAAQAAAAIABAABAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAQANgADAAEECQABABQAAAADAAEECQACABQAAAADAAEECQAEABQAAAADAAEECQAGABQAAABQAGEAaQBuAHQAQgBsAG8AYwBrAAAAAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=='


/** Distinguish embedded font pixels from the thin diagonals of a fallback X. */
async function testCanvasExport() {
	let bytes = Uint8Array.from(atob(BLOCK_FONT), char => char.charCodeAt(0))
	let url = URL.createObjectURL(new Blob([bytes], {type: 'font/ttf'}))
	let css = '@font-face { font-family: PaintFixture; src: url("' + url + '") format("truetype") }'
	let style = document.createElement('style')
	style.textContent = css
	document.head.appendChild(style)

	let renderer = new SVGRenderer(undefined, {simplifyDetails: true, background: 'white'})
	let native = new CanvasRenderer(undefined, {width: 60, height: 60, pixelRatio: 2})
	let scene = new PaintScene(renderer, native)

	try {
		let faces = await document.fonts.load('40px PaintFixture', 'X')
		check(faces.length === 1, 'The synthetic font should be available to the scene')
		let text = new Text('X')
		text.fontFamily = 'PaintFixture, sans-serif'
		text.fontSize = 40
		text.color = 'blue'
		scene.mount(text)
		await scene.untilRendered()
		check(renderer.getElement(text).localName === 'rect', 'Live overview should remain simplified')

		let options = {bounds: new Box(0, 0, 60, 60), pixelRatio: 2}
		let embedded = await renderer.exportString({...options, embedFonts: true})
		check(embedded.includes('data:font/ttf') && !embedded.includes(url), 'Inline the external web font')

		let canvas = await renderer.exportCanvas(options)
		check(canvas.width === 120 && canvas.height === 120, 'Rasterize at requested physical resolution')
		let context = canvas.getContext('2d')
		let top = Math.round(2 * text.lines[0].y) - 60
		for (let target of [canvas, native.el, await native.exportCanvas(options)]) {
			let pixels = target.getContext('2d').getImageData(4, top, 72, 54).data
			for (let i = 0; i < pixels.length; i += 4) {
				check(pixels[i] === 0 && pixels[i + 2] === 255 && pixels[i + 3] === 255,
					'The web font should paint a solid blue X')
			}
		}
		check(context.getImageData(110, 110, 1, 1).data[0] === 255, 'Inherit the renderer background')

		style.remove()
		let explicit = await renderer.exportCanvas({...options, fontCSS: css, background: null})
		let ctx = explicit.getContext('2d')
		check(ctx.getImageData(70, top + 25, 1, 1).data[3] === 255, 'Support explicit font CSS')
		check(ctx.getImageData(110, 110, 1, 1).data[3] === 0, 'Allow transparent output')
		check(!!explicit.toDataURL(), 'The exported bitmap must be readable')
		check(renderer.getElement(text).localName === 'rect', 'Export must leave the live view untouched')
	}
	finally {
		style.remove()
		URL.revokeObjectURL(url)
		scene.dispose()
	}
}


/** Exercise actual ResizeObserver delivery and cleanup for reparented targets. */
async function testContainerSize() {
	let renderer = new SVGRenderer(undefined, {syncContainerSize: true})
	let scene = new PaintScene(renderer)
	let container = document.createElement('div')
	container.style.cssText = 'width:200px;height:80px'
	document.body.append(container)
	renderer.appendTo(container)
	await scene.untilRendered()
	check(renderer.width === 200 && renderer.height === 80, 'Read the initial parent size')

	container.style.width = '250px'
	await frames()
	await scene.untilRendered()
	check(renderer.el.getAttribute('width') === '250', 'Follow parent resizes')
	renderer.remove()
	container.style.width = '300px'
	await frames()
	check(renderer.width === 250 && renderer.scene === scene, 'Stop observing when removed from the DOM')
	container.remove()
	scene.dispose()

	/** Allow resize delivery and the coalesced scene presentation to finish. */
	function frames() {
		return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
	}
}


await testCanvasExport()
await testContainerSize()
await testSVG()
await testTransitions()
await testDeferredMinimap()
