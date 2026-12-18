import {Matrix} from 'ff-kit'
import {
	CanvasRenderer, PaintGestureEvents, ClipPath, CurvePathGroup, Image as PaintImage, Line, PaintGroup, PaintScene, Path, Rect, SVGRenderer, Text,
} from 'lupos.paint'


/** Include the backend and affected geometry in failures. */
function check(ok, message) {
	if (!ok) {
		throw new Error(message)
	}
}


/** Route real browser contacts through both hosts without sharing their gesture history. */
async function testGestures(views, front, group) {
	let [svg, canvas] = views
	let taps = []
	let doubles = []
	let slides = []
	let zoom = []
	let rotated = []
	let holds = 0
	let source = new Map()

	/** Use a stable native target even when moving beyond the original artwork. */
	function touch(view, type, id, x, y = 15) {
		let position = view.viewToClient({x, y})
		let key = view.el.localName + id
		if (type === 'start') {
			source.set(key, document.elementFromPoint(position.x, position.y))
		}
		let target = source.get(key)
		let changedTouches = [new Touch({identifier: id, target, clientX: position.x, clientY: position.y})]
		let event = new TouchEvent('touch' + type, {bubbles: true, cancelable: true, changedTouches})
		target.dispatchEvent(event)
		return event
	}

	group.on('tap', e => {
		check(e.target === front && e.currentTarget === group && e.type === 'tap', 'gesture target')
		check(Math.abs(e.localPoint.x - 15) < 1 && e.touch.identifier === 1, 'gesture coordinates')
		taps.push(e.renderer)
	})
	front.on('double-tap', e => doubles.push(e.renderer))
	front.on('slide', (e, direction) => slides.push(direction))
	front.on('pinch-zoom:transform', (e, matrix) => zoom.push(matrix.a))
	front.on('pinch-transform:transform', (e, matrix) => rotated.push(matrix.b))

	for (let view of views) {
		touch(view, 'start', 1, 15)
		touch(view, 'end', 1, 15)
	}
	check(taps.length === 2 && taps[0] === svg && taps[1] === canvas, 'one tap per view')
	check(!doubles.length, 'no cross-view double tap')
	touch(svg, 'start', 1, 15)
	touch(svg, 'end', 1, 15)
	check(doubles.length === 1 && doubles[0] === svg, 'same-view double tap')

	touch(canvas, 'start', 1, 15)
	touch(canvas, 'move', 1, 100)
	touch(canvas, 'end', 1, 100)
	check(slides.join() === 'right' && taps.length === 3, 'slide uses the original target')

	for (let view of views) {
		touch(view, 'start', 1, 10)
		touch(view, 'start', 2, 20)
		// Both changed fingers must produce one matrix for the complete pair.
		let target = source.get(view.el.localName + 1)
		let changedTouches = [2, 1].map(identifier => {
			let point = view.viewToClient({x: 12, y: identifier === 1 ? 15 : 35})
			return new Touch({identifier, target, clientX: point.x, clientY: point.y})
		})
		target.dispatchEvent(new TouchEvent('touchmove', {bubbles: true, changedTouches}))
		touch(view, 'end', 2, 10, 35)
		touch(view, 'end', 1, 10)
	}
	check(zoom.length === 2 && zoom.every(scale => Math.abs(scale - 2) < 0.01), 'pinch zoom')
	check(rotated.length === 2 && rotated.every(scale => Math.abs(scale - 2) < 0.01), 'pinch rotation')
	check(taps.length === 3, 'pinch is not a tap')

	let hold = () => holds++
	PaintGestureEvents.on(front, 'hold:start', hold, null, {becomeHoldAfterDuration: 5})
	touch(canvas, 'start', 1, 15)
	touch(canvas, 'cancel', 1, 15)
	await new Promise(resolve => setTimeout(resolve, 20))
	check(holds === 0, 'touchcancel clears pending hold')
	touch(canvas, 'start', 1, 15)
	await new Promise(resolve => setTimeout(resolve, 20))
	touch(canvas, 'cancel', 1, 15)
	check(holds === 1, 'configured hold duration')
	touch(canvas, 'start', 1, 15)
	PaintGestureEvents.off(front, 'hold:start', hold)
	PaintGestureEvents.on(front, 'hold:start', hold, null, {becomeHoldAfterDuration: 5})
	await new Promise(resolve => setTimeout(resolve, 20))
	check(holds === 1, 'a replacement listener cannot inherit a pending hold')
	touch(canvas, 'cancel', 1, 15)
	PaintGestureEvents.off(front, 'hold:start', hold)

	front.once('tap', e => {
		e.preventDefault()
		e.stopPropagation()
	})
	touch(canvas, 'start', 1, 15)
	let end = touch(canvas, 'end', 1, 15)
	check(taps.length === 3 && end.defaultPrevented, 'gesture propagation and native default')
}


/** Exercise native SVG targeting and Canvas path queries on the same retained scene. */
async function testInteraction() {
	let options = {width: 240, height: 120, interactable: true}
	let svg = new SVGRenderer(undefined, options)
	let canvas = new CanvasRenderer(undefined, {...options, pixelRatio: 2})
	let scene = new PaintScene(svg, canvas)
	let views = [svg, canvas]
	for (let view of views) {
		view.el.style.cssText = 'position:fixed;top:0;left:0;z-index:10;transform-origin:0 0'
		document.body.appendChild(view.el)
	}

	svg.el.setAttribute('viewBox', '0 0 120 60')
	canvas.el.style.top = '130px'
	canvas.el.style.transform = 'scale(0.75)'
	let base = new Rect(100, 50)
	let front = new Rect(30, 30)
	front.rx = 12
	front.ry = 12
	let group = new PaintGroup()
	group.append(front)
	let line = new Line(40, 10, 90, 10)
	line.strokeWidth = 6
	line.strokeDashArray = [10, 10]
	line.strokeLineCap = 'butt'
	let compound = new Path(CurvePathGroup.fromCurvePaths([
		new Rect(10, 10).getPath(),
		new Rect(20, 20).getPath(),
	]), 'red')
	compound.fillRule = 'evenodd'
	compound.transform = Matrix.i().translate(40, 20)
	scene.root.append(base, group, line, compound)
	await scene.untilRendered()

	/** Query both backends without dispatching events. */
	function pick(x, y, target, reason) {
		for (let view of views) {
			let result = view.hitTest({x, y})
			check(result === target, view.el.localName + ' ' + reason + ' got ' + result?.constructor.name)
		}
	}

	pick(1, 1, base, 'rounded corner')
	pick(15, 15, front, 'overlap')
	pick(45, 10, line, 'dash')
	pick(55, 10, base, 'dash gap')
	pick(45, 25, base, 'even-odd hole')
	pick(55, 35, compound, 'compound fill')
	pick(105, 15, null, 'background')

	group.clipPath = new ClipPath(new Rect(10, 30).getPath())
	await scene.untilRendered()
	pick(8, 15, front, 'inside clip')
	pick(15, 15, base, 'outside clip')
	group.clipPath = null
	front.fill = null
	front.hitTestMode = 'fill'
	group.disabled = true
	await scene.untilRendered()
	pick(15, 15, base, 'disabled parent')
	group.disabled = false
	await scene.untilRendered()
	pick(15, 15, front, 'explicit fill')
	front.hitTestMode = 'none'
	group.hitTestMode = 'bounds'
	await scene.untilRendered()
	pick(15, 15, group, 'group target')
	group.hitTestMode = 'none'
	front.hitTestMode = 'bounds'
	await scene.untilRendered()
	pick(1, 1, front, 'explicit bounds')

	let clicks = []
	group.on('click', e => {
		clicks.push(e.renderer)
		check(e.target === front && Math.abs(e.localPoint.x - 16) < 1, 'coordinate conversion')
	})
	for (let view of views) {
		let client = view.viewToClient({x: 16, y: 16})
		let native = document.elementFromPoint(client.x, client.y)
		native.dispatchEvent(new MouseEvent('click', {bubbles: true, clientX: client.x, clientY: client.y}))
	}
	check(clicks.length === 2 && clicks[0] === svg && clicks[1] === canvas, 'one delegated click per view')

	await testGestures(views, front, group)

	let moves = []
	front.on('pointerleave', e => moves.push(e.renderer))
	group.cursor = 'pointer'
	await scene.untilRendered()
	canvas.el.dispatchEvent(new PointerEvent('pointermove', {
		pointerId: 7, pointerType: 'mouse', clientX: 12, clientY: 142,
	}))
	check(canvas.el.style.cursor === 'pointer', 'cursor inheritance')
	group.transform = Matrix.i().translate(68, 18)
	await scene.untilRendered()
	check(moves.includes(canvas) && canvas.el.style.cursor !== 'pointer', 'stationary pointer')
	pick(15, 15, base, 'moved out')
	pick(80, 35, front, 'moved in')

	let text = new Text('Hello')
	scene.mount(text)
	await scene.untilRendered()
	let span = svg.getElement(text).firstElementChild
	let resolved = null
	text.on('click', e => resolved = e.target)
	span.dispatchEvent(new MouseEvent('click', {bubbles: true, clientX: 10, clientY: 10}))
	check(resolved === text, 'tspan ownership')
	check(canvas.hitTest({x: 4, y: text.lines[0].y - 2}) === text, 'text run')

	let bitmap = document.createElement('canvas')
	bitmap.width = 40
	bitmap.height = 10
	let image = new PaintImage(bitmap.toDataURL(), 20, 20)
	image.transform = Matrix.i().translate(70, 0)
	image.fit = 'contain'
	scene.mount(image)
	check(await image.untilLoaded(), 'image load')
	await scene.untilRendered()
	pick(76, 3, base, 'contain margin')
	pick(76, 11, image, 'contain destination')

	// Each touch keeps its own initial target, even after crossing a sibling.
	let contacts = []
	let contact = (identifier, x) => new Touch({
		identifier, target: canvas.el, clientX: x * 0.75, clientY: 130 + 35 * 0.75,
	})
	scene.root.on('touchend', e => contacts.push([e.touch.identifier, e.target]))
	for (let type of ['touchstart', 'touchend']) {
		let changedTouches = type === 'touchstart'
			? [contact(1, 80), contact(2, 10)]
			: [contact(1, 10), contact(2, 80)]
		canvas.el.dispatchEvent(new TouchEvent(type, {bubbles: true, changedTouches}))
	}
	check(contacts.length === 2 && contacts[0][1] === front && contacts[1][1] === base, 'initial contact targets')

	let wheel = new WheelEvent('wheel', {clientX: 8, clientY: 157, cancelable: true, deltaY: 13})
	scene.root.on('wheel', e => {
		if (e.deltaY === 13) {
			e.preventDefault()
		}
	})
	canvas.el.dispatchEvent(wheel)
	check(wheel.defaultPrevented, 'wheel cancellation')

	// A cursor mutation must leave the retained Canvas bitmap untouched.
	let context = canvas.el.getContext('2d')
	let clear = context.clearRect
	let cleared = false
	context.clearRect = function(...args) {
		cleared = true
		clear.apply(this, args)
	}
	base.cursor = 'crosshair'
	await scene.untilRendered()
	context.clearRect = clear
	check(!cleared, 'cursor-only presentation redrew the bitmap')

	// Synthetic PointerEvents cannot activate native pointer capture.
	let captured = []
	let lost = []
	scene.root.on('pointerdown', e => e.setPointerCapture())
	scene.root.on('pointermove', e => {
		if (e.hasPointerCapture() && e.clientPoint.x === 320) {
			captured.push(e.renderer)
		}
	})
	scene.root.on('lostpointercapture', e => lost.push(e.renderer))
	await fetch('/drag', {method: 'POST'})
	check(captured.length === 2 && captured[0] === svg && captured[1] === canvas, 'native drag outside both hosts')
	check(lost.length === 2 && lost[0] === svg && lost[1] === canvas, 'automatic native release')
	scene.dispose()
	for (let view of views) {
		view.remove()
	}
}


await testInteraction()
