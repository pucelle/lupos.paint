import {Box, Matrix, Selections} from 'ff-kit'
import {
	BirdEyeView, CanvasRenderer, Hyperlink, PaintScene, PaintView, Rect,
	ResizeController, SelectionController, SVGRenderer, ViewDragger,
} from 'lupos.paint'


/** Surface the failed interaction in the browser harness. */
function check(value, message) {
	if (!value) {
		throw new Error(message)
	}
}


/** Fixed hosts correspond to the two native pointer paths in the test driver. */
function host(top) {
	let el = document.createElement('div')
	el.style.cssText = 'position:fixed;left:0;width:220px;height:120px;z-index:100;top:' + top + 'px'
	document.body.appendChild(el)
	return el
}


let first = host(0)
let second = host(130)
let overview = host(260)
let canvas = new CanvasRenderer(undefined, {width: 220, height: 120})
let svg = new SVGRenderer(undefined, {width: 220, height: 120})
canvas.appendTo(first)
svg.appendTo(second)
let scene = new PaintScene(canvas, svg)
let main = new PaintView(canvas, {viewer: {transition: false, maxZoom: 3, inertia: false}})
let other = new PaintView(svg, {viewer: {panButton: 'none'}, shortcuts: false})
let link = new Hyperlink()
link.href = '/example'
let rect = new Rect(60, 60, 'red')
link.appendChild(rect)
scene.mount(link)
await scene.untilRendered()
check(first.children.length === 1, 'overlay must be lazy')
let camera = main.viewer
camera.setZoom(4, {x: 20, y: 20})
check(camera.currentZoom === 3 && camera.currentMatrix.e === -40, 'zoom anchor and limits')
check(other.viewer.currentZoom === 1, 'independent cameras')
camera.reset()
let command = camera.startInteractiveTransform()
command.update(Matrix.i().translateSelf(4, 1))
command.update(Matrix.i().translateSelf(8, 2))
command.end()
command.update(Matrix.i())
check(camera.currentPosition.x === 8, 'cumulative interactive transform')
camera.reset()
let wheel = new WheelEvent('wheel', {clientX: 20, clientY: 20, deltaY: -50, cancelable: true})
canvas.el.dispatchEvent(wheel)
check(wheel.defaultPrevented && camera.targetZoom > 1 && other.viewer.targetZoom === 1, 'wheel target')
camera.finish()
check(camera.currentZoom > 1, 'wheel completion')
camera.reset()
let release = camera.anchorElement(rect)
rect.transform = Matrix.i().translateSelf(10, 0)
await scene.untilRendered()
check(camera.currentMatrix.e === -10, 'anchor correction in same frame')
release()
rect.transform = Matrix.i()
camera.reset()
let mini = new BirdEyeView(main)
mini.appendTo(overview)
await scene.untilRendered()
check(mini.indicator.points.length === 4 && scene.renderers.length === 3, 'overview projection')
let before = mini.indicator.points[0].x
camera.moveBy({x: 10, y: 0})
await scene.untilRendered()
check(mini.indicator.points[0].x < before, 'overview follows pan')
camera.reset()
await scene.untilRendered()

check(main.shortcuts === main.input.shortcuts, 'shared shortcut ownership')
let manual = 0
let native = 0
other.shortcuts.add('A', () => { manual++ })
other.input.on('keydown', () => { native++ })
svg.el.dispatchEvent(new KeyboardEvent('keydown', {key: 'a', bubbles: true, cancelable: true}))
check(native === 1 && manual === 0, 'disabled shortcuts still route input')
check(other.shortcuts.trigger('A') && manual === 1, 'manual shortcuts stay available')

let cancelledByEscape = false
let cancel = () => { cancelledByEscape = true }
main.interactions.acquire(99, cancel)
let releaseEscape = main.shortcuts.addExclusive('Escape', () => {})
let escape = () => canvas.el.dispatchEvent(new KeyboardEvent('keydown', {
	key: 'Escape', bubbles: true, cancelable: true,
}))
check(!escape() && !cancelledByEscape, 'shortcut handles Escape before paint cancellation')
releaseEscape()
check(escape() && cancelledByEscape, 'unhandled Escape cancels the interaction')
main.interactions.release(99, cancel)

let shortcuts = 0
main.shortcuts.add('A', () => { shortcuts++ })
main.input.focus()
for (let isComposing of [true, false]) {
	canvas.el.dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, key: 'a', isComposing}))
}
check(shortcuts === 1 && document.activeElement === canvas.el, 'focused shortcuts skip composition')
let received = []
for (let type of ['keypress', 'compositionstart', 'paste']) {
	main.input.on(type, event => received.push(event))
	let event = new Event(type, {bubbles: true})
	canvas.el.dispatchEvent(event)
	check(received.at(-1) === event, 'native event forwarding ' + type)
}
let opened = []
let original = window.open
window.open = url => opened.push(url)
scene.root.once('click', event => event.preventDefault())
for (let i = 0; i < 2; i++) {
	canvas.el.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, clientX: 20, clientY: 20}))
}
check(opened.length === 1 && opened[0].endsWith('/example'), 'preventable hyperlink')

let dragger = new ViewDragger(rect, {view: main, autoScroll: false})
let events = []
for (let name of ['started', 'moved', 'finished', 'cancelled', 'ended']) {
	dragger.on(name, () => events.push(name))
}
let selected = new Selections()
let selection = new SelectionController(other, {selection: selected, query: () => [1]})
rect.transform = Matrix.i().translateSelf(0, 0)
await scene.untilRendered()
await fetch('/press', {method: 'POST'})
check(opened.length === 2 && !events.length, 'ordinary click survives capture')
await fetch('/drag-inside', {method: 'POST'})
check(opened.length === 2 && events.includes('finished'), 'drag must not activate link')
window.open = original
events.length = 0
await fetch('/drag', {method: 'POST'})
check(events.join() === 'started,moved,finished,ended', 'captured drag ' + events)
check(camera.currentMatrix.e === 0, 'child drag excludes camera')
dragger.dispose()
let ancestor = new ViewDragger(link, {view: main, autoScroll: false})
let cancelled = 0
ancestor.on('moved', event => {
	rect.remove()
	canvas.releasePointerCapture(event.pointerId)
})
ancestor.on('cancelled', () => cancelled++)
await fetch('/drag-inside', {method: 'POST'})
check(cancelled === 1 && !ancestor.dragging, 'capture loss after detaching the child')
ancestor.dispose()
link.appendChild(rect)
let resize = new ResizeController(main, {box: new Box(30, 30, 100, 60)})
let finished
resize.on('resize-finished', event => finished = event.box)
rect.transform = Matrix.i().translateSelf(100, 0)
await scene.untilRendered()
await main.overlay.scene.untilRendered()
await fetch('/drag', {method: 'POST'})
check(finished?.width === 0, 'overlay handle drag')
check(selected.getSelected()[0] === 1 && !selection.rect.parent, 'background selection')
resize.dispose()
selection.dispose()
mini.dispose()
let owned = new BirdEyeView(main)
owned.appendTo(overview)
await scene.untilRendered()
owned.remove()
check(scene.renderers.length === 2, 'overview cleanup')
canvas.remove()
check(!canvas.interactable && !first.children.length, 'view suspension')
canvas.appendTo(first)
check(canvas.interactable && first.children.length === 2, 'view remount')
canvas.el.dispatchEvent(new KeyboardEvent('keydown', {key: 'a', bubbles: true}))
check(shortcuts === 2, 'one shortcut after remount')
owned.appendTo(overview)
main.dispose()
check(!owned.renderer.scene && !overview.children.length, 'owned minimap released')
other.dispose()
check(!main.shortcuts.trigger('A') && !other.shortcuts.trigger('A'), 'disposed views clear shortcut bindings')
canvas.el.dispatchEvent(new KeyboardEvent('keydown', {key: 'a', bubbles: true}))
canvas.el.dispatchEvent(new Event('paste', {bubbles: true}))
check(shortcuts === 2 && received.length === 3, 'disposed input released')
check(!canvas.interactable && !canvas.el.hasAttribute('tabindex') && first.children.length === 1, 'dispose')
scene.dispose()
first.remove()
second.remove()
overview.remove()
