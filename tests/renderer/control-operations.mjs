import {Box, Matrix, Selections} from 'ff-kit'
import {
	fly, Transition, CanvasRenderer, PaintScene, PaintView, PointerTracker, Rect, ResizeController,
	ResizeHandles, SelectionController, SelectionRect, ViewDragger,
} from 'lupos.paint'


/** Run trusted input through Chromium and wait for the resulting feedback. */
async function gesture(path) {
	await fetch('/' + path, {method: 'POST'})
	await scene.untilRendered()
}


/** Include actual values when an interaction fails. */
function check(ok, label) {
	if (!ok) {
		throw new Error(label)
	}
}


let host = document.createElement('div')
host.style.cssText = 'position:fixed;top:0;left:0;width:200px;height:120px;z-index:500'
document.body.append(host)
let canvas = new CanvasRenderer(undefined, {width: 200, height: 120})
canvas.appendTo(host)
let scene = new PaintScene(canvas)
let view = new PaintView(canvas, {viewer: {transition: false, inertia: false}})
let camera = view.viewer
let node = new Rect(120, 80, 'blue')
scene.mount(node)
await scene.untilRendered()

let log = []
for (let type of ['view-transition-started', 'view-updated', 'view-transition-ended', 'view-update-ended']) {
	camera.on(type, () => log.push(type))
}
camera.options.transition = {duration: 120, delay: 10}
camera.moveBy({x: 5, y: 0})
camera.moveBy({x: 10, y: 0})
camera.finish()
await scene.untilRendered()
check(camera.currentPosition.x === 15, 'accumulated animation')
check(log.join() === 'view-transition-started,view-updated,view-transition-ended,view-update-ended', 'camera events ' + log)
camera.options.transition = false
camera.reset()
await scene.untilRendered()
camera.anchorElement(node)
node.transform = Matrix.i().translateSelf(10, 0)
await scene.untilRendered()
check(!camera.hasAnchored() && camera.currentPosition.x === -10, 'temporary anchor expiration')
let release = camera.anchorElement(node, undefined, {duration: 'manual'})
node.transform = Matrix.i()
await scene.untilRendered()
check(camera.hasAnchored(), 'persistent anchor')
release()

// Keep only transitions on the anchored path in the completion boundary.
scene.transitions.manual = true
let sibling = new Rect(1, 1)
scene.mount(sibling)
await scene.untilRendered()
camera.anchorElement(node)
new Transition(node).enter(fly({x: 20, duration: 100, easing: 'linear'}))
new Transition(sibling).enter(fly({x: 5, duration: 200, easing: 'linear'}))
await scene.untilRendered()
scene.transitions.advance(50)
await scene.untilRendered()
check(camera.hasAnchored() && Math.abs(camera.currentPosition.x + 10) < 0.01, 'anchor follows running transition')
scene.transitions.advance(50)
await scene.untilRendered()
check(!camera.hasAnchored() && scene.transitions.running, 'unrelated motion does not prolong anchor')
scene.transitions.finish()
sibling.remove()
await scene.untilRendered()

camera.options.padding = [10, 20, 30, 40]
camera.centerBox(new Box(0, 0, 400, 150), {ensureTopLeft: true})
check(camera.currentPosition.x === 40 && camera.currentPosition.y === 10, 'leading alignment')
camera.fitContent({maxZoom: 0.8})
check(Math.abs(camera.currentZoom - 0.8) < 1e-8, 'fit cap')
camera.options.padding = 0
camera.reset()
await scene.untilRendered()

for (let mode of ['zoom', 'scroll', 'none']) {
	camera.options.wheelTo = mode
	let wheel = new WheelEvent('wheel', {clientX: 30, clientY: 30, ctrlKey: true, deltaY: -20, cancelable: true})
	canvas.el.dispatchEvent(wheel)
	check(wheel.defaultPrevented === (mode !== 'none'), 'wheel cancellation ' + mode)
	camera.finish()
	check(mode === 'scroll' ? camera.currentZoom > 1 : camera.currentZoom === 1, 'wheel inversion ' + mode)
	check(mode !== 'zoom' || camera.currentPosition.y === 20, 'wheel pan')
	camera.reset()
}
camera.options.panButton = 'right'
let menu = new MouseEvent('contextmenu', {bubbles: true, button: 2, clientX: 30, clientY: 30, cancelable: true})
canvas.el.dispatchEvent(menu)
check(menu.defaultPrevented, 'right pan cancels context menu')
camera.options.panButton = 'left'

let tracker = new PointerTracker(view, {autoScroll: false})
let destination
tracker.on('finished', event => destination = event.target)
tracker.start()
await gesture('press')
check(!tracker.active && destination === node, 'free pointer destination')
tracker.start()
canvas.el.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', cancelable: true, bubbles: true}))
check(!tracker.active, 'free tracking Escape')

let destinations = []
tracker.on('moved', event => destinations.push(event))
tracker.once('started', () => {
	tracker.cancel()
	tracker.start()
})
tracker.start()
canvas.el.dispatchEvent(new PointerEvent('pointermove', {clientX: 25, clientY: 30, bubbles: true}))
check(tracker.active && !destinations.length, 'restarting during started discards the previous sample')
canvas.el.dispatchEvent(new PointerEvent('pointermove', {clientX: 35, clientY: 30, bubbles: true}))
check(destinations.length === 1 && destinations[0]?.target === node, 'restarted tracker receives new input')
tracker.dispose()

let edgeOptions = {edgeSize: 30, edgeSpeed: 200}
let edge = new PointerTracker(view, edgeOptions)
let moves = []
edge.on('moved', event => moves.push(event.scenePoint.x))
edge.start()
canvas.el.dispatchEvent(new PointerEvent('pointermove', {clientX: 197, clientY: 60, bubbles: true}))
for (let i = 0; i < 8 && moves.length < 2; i++) {
	await new Promise(requestAnimationFrame)
}
check(moves.length >= 2 && moves.at(-1) > moves[0], 'stationary edge movement ' + moves)
edgeOptions.edgeSize = 0
canvas.el.dispatchEvent(new PointerEvent('pointermove', {clientX: 197, clientY: 60, bubbles: true}))
let stoppedAt = moves.length
await new Promise(requestAnimationFrame)
await new Promise(requestAnimationFrame)
check(moves.length === stoppedAt, 'a zero edge size stops an active scroll loop')
edge.dispose()
camera.reset()
await scene.untilRendered()

let dragger = new ViewDragger(node, {view, holdToStart: true, autoScroll: false})
let starts = []
let initialSample
let movedSample
let preview = new Rect(8, 8, 'orange')
let previewOptions
let previewLayer
let offset
let target
dragger.on('started', event => {
	initialSample = event
	starts.push(event.fromHold)
	dragger.setFollowingElement(preview, previewOptions)
	if (preview instanceof SelectionRect) {
		check(preview.connected, 'drag connects component artwork')
	}
	previewLayer = preview.parent.parent
})
dragger.on('moved', event => {
	movedSample = event
	offset = preview.parent.transform.e
	target = event.getHitTarget()
})
dragger.once('will-start', event => event.preventDefault())
await gesture('drag-inside')
check(!starts.length && camera.currentPosition.x === 20, 'veto falls through to camera')
camera.reset()
await scene.untilRendered()
await gesture('drag-inside')
check(starts.length === 1 && offset === 20 && target === node && !preview.scene && !preview.parent, 'drag preview and drop target')
check(initialSample !== movedSample && initialSample.viewOffset.x === 0 && movedSample.viewOffset.x === 20,
	'drag samples keep their original displacement')
check(initialSample.startScenePoint !== initialSample.scenePoint
	&& initialSample.startScenePoint.equals(initialSample.scenePoint)
	&& movedSample.startScenePoint.equals(initialSample.scenePoint), 'the initial scene position stays fixed')
await gesture('touch-pan')
check(starts.length === 1 && camera.currentPosition.x > 0, 'pan before touch hold')
camera.reset()
await scene.untilRendered()
await gesture('touch-hold')
check(starts.length === 2 && starts[1] && !preview.scene && camera.currentPosition.x === 0, 'long press ' + starts)
await gesture('touch-pinch')
check(camera.currentZoom > 1 && !dragger.dragging, 'pinch takes both contacts ' + camera.currentZoom)

camera.reset()
camera.setZoom(2, {x: 0, y: 0})
await scene.untilRendered()
await gesture('drag-inside')
check(previewLayer === view.overlay.sceneLayer && offset === 10, 'default preview follows scene units')
preview = new SelectionRect()
previewOptions = {coordinates: 'view'}
await gesture('drag-inside')
check(previewLayer === view.overlay.viewLayer && offset === 20, 'fixed preview follows view pixels')
check(!preview.connected && !preview.parent, 'drag releases component artwork')
dragger.dispose()
camera.reset()
await scene.untilRendered()

// Equal-priority draggers follow the path from target to root.
let child = new ViewDragger(node)
let parent = new ViewDragger(scene.root)
let winners = []
child.on('started', () => winners.push('child'))
parent.on('started', () => winners.push('parent'))
await gesture('drag-inside')
check(winners.join() === 'child', 'child wins before parent')

// Releasing the first candidate during approval must leave capture for its parent.
child.once('will-start', () => child.cancel())
await gesture('drag-inside')
check(winners.join() === 'child,parent', 'parent inherits a cancelled drag')

child.once('will-start', event => view.interactions.release(event.originalEvent.pointerId, child.cancel))
await gesture('drag-inside')
check(winners.join() === 'child,parent,parent', 'withdrawn candidate cannot reclaim the pointer')

for (let interrupt of [
	() => view.input.fire('keydown', new KeyboardEvent('keydown', {key: 'Escape'})),
	() => window.dispatchEvent(new Event('blur')),
]) {
	scene.root.once('pointerdown', event => {
		interrupt()
		check(!view.interactions.$busy(event.pointerId), 'pending drag released on interruption')
	})
	await gesture('drag-inside')
}
check(winners.length === 3 && camera.currentPosition.x === 0, 'interrupted gestures stay cancelled')
child.dispose()
parent.dispose()

let handles = new ResizeHandles()
let calls = 0
let artwork = new SelectionRect({fill: 'red'})
let proposed
let resize = new ResizeController(view, {
	box: new Box(30, 0, 100, 100),
	handles,
	showHandles: false,
	preview: () => artwork,
	getConstraints: () => {
		calls++
		return {minSize: {width: 90, height: 10}}
	},
})
check(handles.connected && handles.parent === view.overlay.viewLayer, 'resize connected in view coordinates')
let resizeEvents = []
for (let type of ['resize-started', 'resize-finished', 'resize-cancelled', 'resize-ended']) {
	resize.on(type, () => resizeEvents.push(type))
}
resize.on('resize-started', () => check(artwork.connected, 'resize connects component artwork'))
resize.on('resize-ended', () => {
	check(!artwork.connected && !artwork.parent && !resize.dragger.dragging, 'resize cleanup')
})
resize.on('resize-finished', event => proposed = event.box)
await view.overlay.scene.untilRendered()
await gesture('drag-inside')
check(proposed?.width === 90 && calls === 1 && !artwork.scene, 'edge preview and constraint ' + proposed?.width)
check(resizeEvents.join() === 'resize-started,resize-finished,resize-ended', 'resize events ' + resizeEvents)

resizeEvents.length = 0
resize.once('resize-started', () => resize.dragger.cancel())
await view.overlay.scene.untilRendered()
await gesture('drag-inside')
check(resizeEvents.join() === 'resize-started,resize-cancelled,resize-ended', 'resize cancellation ' + resizeEvents)
resize.dispose()
check(!handles.connected && !handles.parent, 'resize disconnected')
await view.overlay.scene.untilRendered()

// Removing the target during a live drag cancels the sample being processed.
let resizeTarget = new Rect(100, 100)
resizeTarget.transform = Matrix.i().translateSelf(30, 0)
scene.mount(resizeTarget)
await scene.untilRendered()
let live = new ResizeController(view, {
	element: resizeTarget,
	behavior: 'live',
	showHandles: false,
})
let liveEvents = []
live.once('resize-started', () => resizeTarget.remove())
for (let type of ['resize-updated', 'resize-cancelled', 'resize-ended']) {
	live.on(type, () => liveEvents.push(type))
}
await view.overlay.scene.untilRendered()
await gesture('drag-inside')
check(liveEvents.join() === 'resize-cancelled,resize-ended', 'removed resize target ' + liveEvents)
live.dispose()
await view.overlay.scene.untilRendered()

let selection = new Selections()
selection.select([1, 2])
let rect = new SelectionRect({stroke: 'red'})
let controller = new SelectionController(view, {
	rect, fill: 'blue',
	selection, canStart: () => true, query: () => [2, 3], mode: 'toggle', autoScroll: false,
})
check(controller.rect === rect && rect.stroke === 'red' && rect.fill === 'blue', 'custom selection visual')
let mounts = 0
rect.on('connected', () => mounts++)
let events = []
for (let type of ['selection-started', 'selection-updated', 'selection-finished', 'selection-ended']) {
	controller.on(type, () => events.push(type))
}
await gesture('drag-inside')
check(events.join() === 'selection-started,selection-updated,selection-finished,selection-ended', 'selection events ' + events)
check(selection.getSelected().join() === '1,3', 'custom selection wins over camera')
selection.select([1])
controller.once('selection-updated', () => controller.dragger.cancel())
await gesture('drag-inside')
check(selection.getSelected().join() === '1,3' && !controller.rect.parent, 'cancel restores selection')
check(selection.getLatestTouched() === 1, 'cancel restores the Shift anchor')
check(mounts === 2 && !rect.connected, 'selection reconnects and disconnects on cancel')

// An ordinary root dragger takes precedence even when selection registered first.
let tool = new ViewDragger(scene.root)
let toolStarts = 0
tool.on('started', () => toolStarts++)
await gesture('drag-inside')
check(toolStarts === 1 && mounts === 2, 'root tool wins over selection')
tool.dispose()

// Reconnect pan after selection to exercise the opposite registration order.
view.enabled = false
view.enabled = true
await gesture('drag-inside')
check(events.at(-2) === 'selection-finished' && mounts === 3 && camera.currentPosition.x === 0,
	'selection still wins when pan is registered last')
controller.dispose()

// Detaching the renderer during a query must discard the pending matches.
let interrupted = new SelectionController(view, {
	selection,
	canStart: () => true,
	query: () => {
		scene.removeRenderer(canvas)
		return [999]
	},
})
let before = selection.getSelected().join()
let interruptedEvents = []
for (let type of ['selection-updated', 'selection-cancelled', 'selection-ended']) {
	interrupted.on(type, () => interruptedEvents.push(type))
}
await gesture('drag-inside')
check(interruptedEvents.join() === 'selection-cancelled,selection-ended', 'query cancellation ' + interruptedEvents)
check(selection.getSelected().join() === before && !interrupted.rect.parent, 'query restores selection')
interrupted.dispose()
scene.addRenderer(canvas)
await scene.untilRendered()

let pendingResize = new ResizeController(view, {box: new Box(100, 60, 30, 30)})
let disposed = false
scene.root.once('pointerdown', event => {
	view.dispose()
	disposed = !view.interactions.$busy(event.pointerId)
})
await gesture('drag-inside')
check(disposed, 'view disposal releases a pending pan')
check(!pendingResize.handles.parent, 'view disposal removes resize handles')
scene.dispose()
host.remove()
