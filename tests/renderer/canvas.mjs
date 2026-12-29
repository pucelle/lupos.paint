import {Box, Matrix} from 'ff-kit'
import {
	CanvasRenderer, Circle, ClipPath, CubicBezier, EllipticalArc, Line, LinearGradient,
	Mask, PaintGroup, PaintScene, Pattern, Polygon, Polyline, QuadraticBezier, RadialGradient,
	Rect, RichText, SVGRenderer, Text, Transition, fade, fly, pathGrow,
} from 'lupos.paint'


/** Surface browser failures through the integration runner. */
function check(ok, message) {
	if (!ok) {
		throw new Error(message)
	}
}


/** Read premultiplied compositing results through the public host. */
function pixels(canvas) {
	return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
}


/** Compare every pixel and report the first discrepancy with its mutation and position. */
function compare(a, b, message) {
	let left = pixels(a)
	let right = pixels(b)
	check(a.width === b.width && a.height === b.height, message + ' dimensions')
	let peak = 0
	let count = 0
	let index = 0
	for (let i = 0; i < left.length; i++) {
		if (left[i] !== right[i]) {
			let difference = Math.abs(left[i] - right[i])
			if (difference > peak) {
				peak = difference
				index = i
			}
			count++
		}
	}

	if (peak) {
		let p = Math.floor(index / 4)
		throw new Error(message + ' at ' + p % a.width + ', ' + Math.floor(p / a.width)
			+ ' channel ' + index % 4 + ' partial ' + left[index] + ' full ' + right[index]
			+ ' peak ' + peak + ' changed channels ' + count)
	}
}


/** Pixel reference for views sharing one scene through a sequence of mutations. */
async function incremental() {
	let options = {width: 240, height: 160, pixelRatio: 1}
	let live = new CanvasRenderer(undefined, options)
	let full = new CanvasRenderer(undefined, {...options, partialRendering: false})
	let scene = new PaintScene(live, full)
	scene.transitions.manual = true

	let backdrop = new Rect(240, 160, 'ivory')
	let group = new PaintGroup()
	group.transform = Matrix.i().translate(15, 15)
	group.opacity = 0.65
	let a = new Rect(32, 25, 'tomato')
	let b = new Circle(14, 'green')
	b.transform = Matrix.i().translate(25, 18)
	group.append(a, b)
	let text = new Text('Alpha')
	text.transform = Matrix.i().translate(85, 25)
	text.fontStyle = 'italic'
	text.letterSpacing = 2

	let line = new Line(15, 90, 190, 90, 'navy')
	line.strokeWidth = 6
	line.strokeLineCap = 'round'
	line.strokeDashArray = [10, 4]
	let overlay = new Rect(14, 140, '#4449')
	overlay.transform = Matrix.i().translate(30, 0)
	scene.root.append(backdrop, group, text, line, overlay)

	/** All views have consumed the same dirty flags before comparing. */
	async function verify(step) {
		await scene.untilRendered()
		compare(live.el, full.el, step)
	}

	await verify('initial')
	a.transform = Matrix.i().translate(20, 10)
	await verify('move across unchanged graphic')
	a.width = 49
	a.stroke = 'violet'
	a.strokeWidth = 4
	await verify('grow and stroke')
	a.transform = Matrix.i().rotate(0.4).translate(20, 10)
	await verify('rotate')
	b.fill = 'aqua'
	await verify('change fill')
	group.opacity = 0.4
	await verify('nested group opacity')
	group.prepend(b)
	await verify('reorder leaves')
	group.clipPath = new ClipPath(new Rect(48, 34).getPath())
	await verify('clip group')
	group.clipPath.path = new Rect(32, 24).getPath()
	await verify('shrink clip')
	group.clipPath = null
	let maskRect = new Rect(64, 80, 'white')
	group.mask = new Mask(maskRect)
	await verify('group mask')
	maskRect.fill = '#888'
	await verify('edit mask content')
	b.opacity = 0.6
	await verify('nested isolation inside mask')
	scene.root.append(b)
	await verify('reparent')
	scene.root.append(group)
	await verify('move group across siblings')
	group.visible = false
	await verify('hide')
	group.visible = true
	group.transform = Matrix.i().translate(35, 10)
	await verify('show and move')
	text.text = 'Å'
	await verify('shrink text and remove overhang')
	let rich = new RichText('<u><s style="background-color:yellow;color:blue">Rich</s></u>')
	scene.root.append(rich)
	await verify('add decorated HTML text')
	rich.html = '<b>Hi</b>'
	await verify('remove inline decoration and background')
	rich.remove()
	await verify('remove HTML text')
	overlay.remove()
	await verify('remove')
	group.append(overlay)
	await verify('remount')
	line.strokeDashOffset = 4
	line.reshape = {gradientStroking: {startWidth: 12, endWidth: 4}}
	await verify('tapered dashed path')
	let timing = {duration: 100, easing: 'linear'}
	new Transition(line).enter([fly({...timing, x: 30}), pathGrow(timing), fade(timing)])
	await verify('start reveal')
	for (let step of [20, 35, 45]) {
		scene.transitions.advance(step)
		await verify('advance reveal by ' + step)
	}
	for (let target of [live, full]) {
		target.viewport.transform = Matrix.i().scale(1.3).translate(-8, 2)
		target.resize(250, 170, 1.5)
	}
	await verify('zoom and resize')
	line.stroke = 'red'
	await verify('change tapered stroke after zoom')
	group.remove()
	await verify('remove transformed group')
	scene.dispose()
}


/** Verify export isolation, per-target resolution, culling and cache reuse. */
async function resourcesAndExport() {
	let view = new CanvasRenderer(undefined, {width: 120, height: 60, pixelRatio: 2})
	let scene = new PaintScene(view)
	let gradient = new LinearGradient([{offset: 0, color: 'red', opacity: 0.5}, {offset: 1, color: 'blue'}])
	gradient.x2 = 40
	let shape = new Rect(40, 25, gradient)
	let far = new Rect(10, 5, 'lime')
	far.transform = Matrix.i().translate(220, 10)
	let branch = new PaintGroup()
	branch.opacity = 0.5
	branch.append(far)
	scene.root.append(shape, branch)
	await scene.untilRendered()

	check(view.el.width === 240 && view.el.style.width === '120px', 'Independent logical dimensions')
	let ctx = view.el.getContext('2d')
	let alpha = ctx.getImageData(0, 4, 1, 1).data[3]
	check(alpha >= 126 && alpha <= 132, 'Gradient stop opacity')
	let live = view.el.toDataURL()
	let crop = await view.exportCanvas({root: far, padding: 2, pixelRatio: 3})
	check(crop.width === 42 && crop.height === 27, 'Subtree export with padding')
	let center = crop.getContext('2d').getImageData(12, 12, 1, 1).data
	check(center[1] === 255 && center[3] === 128, 'Export culled leaf with inherited alpha')
	let viewport = await view.exportCanvas({useViewport: true, pixelRatio: 2})
	compare(view.el, viewport, 'viewport export')
	for (let type of ['image/png', 'image/jpeg', 'image/webp']) {
		let blob = await view.exportBlob({type, width: 240, quality: 0.9})
		check(blob.type === type && blob.size > 0, 'Encode ' + type)
	}
	check(live === view.el.toDataURL(), 'Export leaves the live bitmap unchanged')

	let tile = new Rect(5, 10, 'blue')
	let pattern = new Pattern(tile)
	pattern.width = 10
	pattern.height = 10
	shape.fill = pattern
	await scene.untilRendered()
	check(ctx.getImageData(4, 4, 1, 1).data[2] === 255, 'Repeat pattern tile')
	check(ctx.getImageData(14, 4, 1, 1).data[3] === 0, 'Pattern gap')
	tile.fill = 'red'
	pattern.x = 5
	await scene.untilRendered()
	check(ctx.getImageData(14, 4, 1, 1).data[0] === 255, 'Invalidate and translate pattern')

	let radial = new RadialGradient([{offset: 0, color: 'white'}, {offset: 1, color: 'black'}])
	radial.r = 20
	shape.fill = radial
	await scene.untilRendered()
	check(ctx.getImageData(3, 3, 1, 1).data[0] > 200, 'Radial gradient center')
	check(ctx.getImageData(50, 3, 1, 1).data[0] === 0, 'Radial gradient rim')
	shape.mask = new Mask(new Rect(40, 25, 'black'))
	await scene.untilRendered()
	check(ctx.getImageData(3, 3, 1, 1).data[3] === 0, 'Black luminance mask')
	shape.mask.mode = 'alpha'
	await scene.untilRendered()
	check(ctx.getImageData(3, 3, 1, 1).data[3] === 255, 'Opaque alpha mask')
	scene.dispose()
	check(ctx.getImageData(3, 3, 1, 1).data[3] === 0, 'Release on detach')
}


/** Check native curve paths against the SVG renderer at matching logical resolution. */
async function curves() {
	let options = {width: 200, height: 100, pixelRatio: 1}
	let canvas = new CanvasRenderer(undefined, options)
	let svg = new SVGRenderer(undefined, options)
	let scene = new PaintScene(canvas, svg)
	let points = [{x: 120, y: 10}, {x: 170, y: 60}, {x: 130, y: 75}]
	let polygon = new Polygon(points)
	let polyline = new Polyline(points)
	polyline.transform = Matrix.i().translate(20, 0)
	let arc = new EllipticalArc(15, 70, 85, 70, 40, 20, 0.3, 0, 1)
	let quad = new QuadraticBezier(10, 40, 90, 40, 50, 0)
	let cubic = new CubicBezier(10, 85, 110, 85, 25, 55, 70, 110)
	for (let node of [polygon, polyline, arc, quad, cubic]) {
		node.strokeWidth = 3
		scene.mount(node)
	}

	await scene.untilRendered()
	let expected = pixels(await svg.exportCanvas({useViewport: true}))
	let actual = pixels(canvas.el)
	let total = 0
	let mismatches = 0
	for (let i = 3; i < expected.length; i += 4) {
		total += expected[i]
		mismatches += Math.abs(expected[i] - actual[i])
	}
	check(total > 100000 && mismatches / total < 0.08, 'Curve coverage differs by ' + mismatches / total)
	scene.dispose()
}


/** Nested opacity needs two live layers. Both are reusable on the next pass. */
async function surfaceReuse() {
	let doc = document.implementation.createHTMLDocument()
	let host = doc.createElement('canvas')
	let create = doc.createElement.bind(doc)
	let scratch = []
	doc.createElement = name => {
		let el = create(name)
		if (name === 'canvas') {
			scratch.push(el)
		}
		return el
	}

	let renderer = new CanvasRenderer(host, {width: 500, height: 300, pixelRatio: 1})
	let scene = new PaintScene(renderer)
	let group = new PaintGroup()
	group.opacity = 0.5
	group.transform = Matrix.i().translate(12, 20)
	let leaf = new Rect(30, 12, 'red')
	leaf.opacity = 0.5
	leaf.stroke = 'red'
	leaf.strokeWidth = 4
	group.append(leaf)
	scene.mount(group)
	await scene.untilRendered()
	check(scratch.length === 2 && scratch.every(el => el.width < 40 && el.height < 24),
		'Allocate two tight layers for nested opacity')
	let context = host.getContext('2d')
	check(context.getImageData(13, 26, 1, 1).data[3] === 64, 'Apply alpha once to overlapping fill and stroke')
	leaf.fill = 'blue'
	await scene.untilRendered()
	check(scratch.length === 2, 'Reuse both layers')
	let pixel = context.getImageData(24, 25, 1, 1).data
	check(pixel[2] === 255 && pixel[3] === 64, 'Clear previous scratch content')
	scene.dispose()
	check(scratch.every(el => !el.width && !el.height), 'Release idle storage on detach')
}


/** Compare repeated solid strokes and a translated rectangle against isolated native draws. */
async function sharedDrawingState() {
	let renderer = new CanvasRenderer(undefined, {width: 96, height: 72, pixelRatio: 1})
	let scene = new PaintScene(renderer)
	let reference = document.createElement('canvas')
	reference.width = 96
	reference.height = 72
	let context = reference.getContext('2d')
	let rect = new Rect(54, 24, 'gold')
	rect.setTranslation(10, 10)
	scene.mount(rect)
	let box = new Path2D()
	box.rect(10, 10, 54, 24)
	context.fillStyle = 'gold'
	context.fill(box)

	for (let i = 0; i < 5; i++) {
		let line = new Line(6, 10 + i * 9, 84, 48 - i * 4, i === 3 ? 'blue' : 'red')
		line.strokeWidth = i === 4 ? 5 : 2
		line.strokeLineCap = 'round'
		if (i === 2) {
			line.strokeDashArray = [4, 3]
		}
		scene.mount(line)

		context.save()
		context.lineWidth = line.strokeWidth
		context.lineCap = line.strokeLineCap
		context.strokeStyle = line.stroke
		context.setLineDash(line.strokeDashArray)
		let path = new Path2D()
		path.moveTo(line.x1, line.y1)
		path.lineTo(line.x2, line.y2)
		context.stroke(path)
		context.restore()
	}

	await scene.untilRendered()
	compare(renderer.el, reference, 'shared drawing state')
	scene.dispose()
}


await sharedDrawingState()
await surfaceReuse()
await incremental()
await resourcesAndExport()
await curves()
