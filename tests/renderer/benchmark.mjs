import {Matrix} from 'ff-kit'
import {CanvasRenderer, LinearGradient, PaintGroup, PaintScene, Rect, Transition, fly} from 'lupos.paint'


/** Count submitted primitives and allocations separately from wall-clock draw time. */
class BenchmarkRenderer extends CanvasRenderer {

	/** Record only the renderer's synchronous CPU work. */
	draw(scene, changes) {
		let start = performance.now()
		super.draw(scene, changes)
		this.elapsed = performance.now() - start
	}
}


/** A grid of groups exercises branch rejection and shared native resources. */
async function benchmark(count) {
	let renderer = new BenchmarkRenderer(undefined, {width: 1000, height: count / 10, pixelRatio: 1})
	let scene = new PaintScene(renderer)
	scene.transitions.manual = true
	let gradient = new LinearGradient([{offset: 0, color: 'blue'}, {offset: 1, color: 'green'}])
	gradient.x2 = 5
	let rows = []
	let graphics = []
	let context = renderer.el.getContext('2d')
	let fill = context.fill.bind(context)
	let fillRect = context.fillRect.bind(context)
	let makeGradient = context.createLinearGradient.bind(context)
	let fills = 0
	let gradients = 0
	let paths = new WeakSet()
	let created = 0
	let metrics = []

	context.fill = (path, rule) => {
		fills++
		if (!paths.has(path)) {
			paths.add(path)
			created++
		}
		fill(path, rule)
	}

	context.fillRect = (...args) => {
		fills++
		fillRect(...args)
	}

	context.createLinearGradient = (...args) => {
		gradients++
		return makeGradient(...args)
	}

	/** Keep asynchronous frame waiting outside the timing and record deterministic counts. */
	async function record(operation) {
		await scene.untilRendered()
		metrics.push({count, operation, fills, newPaths: created, gradients, drawMs: renderer.elapsed.toFixed(2)})
		fills = created = gradients = 0
	}

	for (let y = 0; y < count / 100; y++) {
		let row = new PaintGroup()
		row.transform = Matrix.i().translate(0, y * 10)
		for (let x = 0; x < 100; x++) {
			let rect = new Rect(5, 5, gradient)
			rect.transform = Matrix.i().translate(x * 10, 0)
			row.append(rect)
			graphics.push(rect)
		}
		rows.push(row)
		scene.mount(row)
	}

	await record('first draw')
	graphics[1].fill = 'red'
	await record('one color change')
	if (metrics[0].fills !== count || metrics[0].gradients !== 1
		|| metrics[1].fills !== 1 || metrics[1].newPaths !== 0) {
		throw new Error('Unexpected Canvas operation counts: ' + JSON.stringify(metrics))
	}

	rows[0].transform = Matrix.i().translate(2, 1)
	await record('move one row')
	renderer.viewport.transform = Matrix.i().translate(-100, 0)
	await record('pan')
	renderer.viewport.transform = Matrix.i().scale(2)
	await record('zoom')
	for (let graphic of graphics.slice(0, 32)) {
		new Transition(graphic).enter(fly({x: 20, duration: 100, easing: 'linear'}))
	}
	await record('start 32 transitions')
	scene.transitions.advance(50)
	await record('advance 32 transitions')
	scene.transitions.finish()
	await scene.transitions.untilEnd()
	scene.dispose()
	return metrics
}


let results = [...await benchmark(1000), ...await benchmark(10000)]
await fetch('/metrics', {method: 'POST', body: JSON.stringify(results)})

await import('./benchmark-geometry.mjs')
await import('./benchmark-hit.mjs')
await import('./benchmark-stroke.mjs')
await import('./benchmark-text.mjs')
