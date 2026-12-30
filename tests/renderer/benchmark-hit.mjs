import {Matrix} from 'ff-kit'
import {CanvasRenderer, Circle, ClipPath, CubicBezier, CurvePath, CurvePathGroup, PaintGroup, PaintScene, Path, Rect} from 'lupos.paint'
import {contour, measure, median, ROUNDS} from './benchmark-helpers.mjs'


/** Static square cells leave four pixels of empty space between neighbors. */
const COLUMNS = 100
const PITCH = 20
const SIDE = 16
const SAMPLES = 512


/**
 * Compares hit testing for grouped rows, ordered siblings,
 * and a fixed permutation of the same cells.
 */
async function benchmark(count, tree) {
	let grouped = tree === 'rows'
	let renderer = new CanvasRenderer(undefined, {
		width: COLUMNS * PITCH,
		height: count / COLUMNS * PITCH,
		pixelRatio: 1,
		interactable: true,
	})
	let scene = new PaintScene(renderer)
	let cells = []
	renderer.el.style.cssText = 'position:fixed;left:0;top:0'
	renderer.appendTo(document.body)

	for (let y = 0; y < count / COLUMNS; y++) {
		let parent = grouped ? new PaintGroup() : scene.root
		if (grouped) {
			parent.transform = Matrix.i().translate(0, y * PITCH)
			scene.mount(parent)
		}
		for (let x = 0; x < COLUMNS; x++) {

			// A stride coprime to both counts distributes each sibling range across the viewport.
			let index = y * COLUMNS + x
			let slot = tree === 'shuffled' ? index * 3821 % count : index
			let left = slot % COLUMNS * PITCH
			let top = grouped ? 0 : Math.floor(slot / COLUMNS) * PITCH
			let rect = new Rect(SIDE, SIDE)
			rect.transform = Matrix.i().translate(left, top)
			parent.append(rect)
			cells[slot] = rect
		}
	}
	await scene.untilRendered()

	let y = Math.floor(count / COLUMNS / 2) * PITCH + 8.5
	let x = 1008.5
	let traces = {
		repeat: () => ({x, y}),
		jitter: i => ({x: x + i % 5 - 2, y: y + i % 3 - 1}),
		sweep: i => ({x: 740.5 + i, y}),
		gap: i => ({x: 740.5 + i, y: y + 10}),
		scatter: i => ({x: (i * 137) % renderer.width + 0.5, y: (i * 73) % renderer.height + 0.5}),
	}

	let start = performance.now()
	let first = renderer.hitTest({x, y})
	let cold = performance.now() - start
	if (!first) {
		throw new Error('First hit missed the center cell')
	}

	let rows = []
	for (let [trace, sample] of Object.entries(traces)) {
		let points = Array.from({length: SAMPLES}, (_, i) => sample(i))
		let expected = points.map(({x, y}) => {
			let index = Math.floor(y / PITCH) * COLUMNS + Math.floor(x / PITCH)
			return x % PITCH < SIDE && y % PITCH < SIDE ? cells[index] : null
		})

		/** Check every target identity and count the queries served from the last safe circle. */
		function batch(reuse) {
			let anchor
			let radius = 0
			let target
			let skipped = 0
			for (let i = 0; i < points.length; i++) {
				let point = points[i]
				if (reuse && anchor && (point.x - anchor.x) ** 2 + (point.y - anchor.y) ** 2 < radius ** 2) {
					skipped++
				}
				else {
					target = renderer.hitTest(point)
					if (reuse) {
						anchor = point
						radius = safeRadius(point)
					}
				}
				if (expected[i] !== target) {
					throw new Error('Incorrect ' + trace + ' target at ' + i)
				}
			}
			return skipped
		}

		let skipped = batch(true)
		batch(false)
		let baseline = []
		let cached = []
		for (let round = 0; round < ROUNDS; round++) {
			for (let reuse of round % 2 ? [true, false] : [false, true]) {
				let times = reuse ? cached : baseline
				times.push(measure(() => batch(reuse), SAMPLES))
			}
		}
		rows.push({
			count,
			tree,
			trace,
			firstMs: trace === 'repeat' ? cold.toFixed(1) : '',
			hitUs: median(baseline),
			gridCacheUs: median(cached),
			reusePct: Number((100 * skipped / SAMPLES).toFixed(1)),
		})
	}

	scene.dispose()
	renderer.remove()
	return rows
}


/** Benchmark-only distance to the nearest edge in a known disjoint grid.
 * This optimistic estimate cannot account for arbitrary paint order or overlapping shapes.
 */
function safeRadius(point) {
	let x = point.x % PITCH
	let y = point.y % PITCH
	if (x < SIDE && y < SIDE) {
		return Math.min(x, SIDE - x, y, SIDE - y)
	}

	let dx = x < SIDE ? 0 : Math.min(x - SIDE, PITCH - x)
	let dy = y < SIDE ? 0 : Math.min(y - SIDE, PITCH - y)
	return Math.hypot(dx, dy)
}


/** Timings exclude scene creation, drawing and the initial construction of hit bounds. */
async function benchmarkGeometry() {
	for (let count of [100, 1000, 10000]) {
		await runCases('overlap', count, overlap)
	}
	for (let count of [32, 128, 512]) {
		await runCases('compound fill', count, compound)
		await runCases('cubic stroke', count, stroke)
		await runCases('smooth stroke', count, smooth)
		await runCases('connectors', count, connectors)
	}
	for (let depth of [8, 32, 128]) {
		await runCases('clip depth', depth, clipped)
	}
	for (let count of [16, 64, 256]) {
		await runCases('stacked strokes', count, stacked)
	}
}


/** Cycle through nearby positions, keeping every probe away from uncertain edges. */
function probe(trace, x, y, target) {
	let points = Array.from({length: 32}, (_, i) => ({
		x: x + (i % 8 - 3.5) / 4,
		y: y + (Math.floor(i / 8) - 1.5) / 4,
	}))
	return {trace, points, target}
}


/** A corner inside every bounding box forces exact geometry checks down to the back. */
function overlap(root, count) {
	let back = new Rect(50, 50)
	root.append(back)
	let front
	for (let i = 0; i < count; i++) {
		front = new Circle(110 - i % 10)
		front.cx = front.cy = 128
		root.append(front)
	}

	return [
		probe('front', 128, 128, front),
		probe('back', 34, 34, back),
		probe('miss', 222, 222, null),
	]
}


/** Two nested contours test even-odd winding through a hole in the middle. */
function compound(root, count) {
	let shape = new Path(CurvePathGroup.fromCurvePaths([
		contour(count / 2, 100),
		contour(count / 2, 45),
	]))
	shape.fillRule = 'evenodd'
	root.append(shape)
	return [probe('fill', 200, 128, shape), probe('hole', 128, 128, null)]
}


/** Stroke queries must account for the curve outline and joins. */
function outline(count, radius, amplitude) {
	let shape = new Path(contour(count, radius, amplitude), null)
	shape.stroke = 'black'
	shape.strokeWidth = 4
	shape.strokeLineJoin = 'round'
	return shape
}


/** Compare a known stroke vertex with an empty point inside the same box. */
function stroke(root, count, amplitude) {
	let shape = outline(count, 100, amplitude)
	root.append(shape)
	return [probe('edge', 228, 128, shape), probe('center miss', 128, 128, null)]
}


/** Separate crossing connectors share a center but leave the lower-left probe clear. */
function connectors(root, count) {
	let front
	for (let i = 0; i < count; i++) {
		let offset = 20 + 180 * i / count
		front = new CubicBezier(16, 16, 240, 240, 128, offset, 128, 256 - offset)
		front.strokeWidth = 4
		root.append(front)
	}
	return [probe('front', 128, 128, front), probe('miss', 32, 220, null)]
}


/** Smooth near-circular contours isolate segment count from tight turns. */
function smooth(root, count) {
	return stroke(root, count, 0)
}


/** The same leaf covers every point. Only the first and last clips reject probes. */
function clipped(root, depth) {
	let parent = root
	for (let i = 0; i < depth; i++) {
		let group = new PaintGroup()
		let width = i === 0 ? 220 : i === depth - 1 ? 150 : 240
		group.clipPath = new ClipPath(new Rect(width, 250).getPath())
		parent.append(group)
		parent = group
	}
	let leaf = new Rect(256, 256)
	parent.append(leaf)
	return [
		probe('all pass', 128, 128, leaf),
		probe('first rejects', 230, 128, null),
		probe('last rejects', 180, 128, null),
	]
}


/** Combine overlapping boxes with expensive exact checks on 256 cubics per sibling. */
function stacked(root, count) {
	let back = new Rect(140, 140)
	root.append(back)
	let front
	for (let i = 0; i < count; i++) {
		front = outline(256, 90 + i % 10)
		root.append(front)
	}
	return [
		probe('front', 218 + (count - 1) % 10, 128, front),
		probe('back', 128, 128, back),
		probe('miss', 150, 150, null),
	]
}


/** Verify all target identities and report native geometry checks independently of timing. */
async function runCases(scenario, size, setup) {
	let renderer = new CanvasRenderer(undefined, {width: 256, height: 256, pixelRatio: 1})
	let scene = new PaintScene(renderer)
	try {
		let cases = setup(scene.root, size)
		await scene.untilRendered()
		let rows = []
		for (let {trace, points, target} of cases) {

			// Bound the duration of a batch when one miss already costs several frames.
			let start = performance.now()
			let first = renderer.hitTest(points[0])
			let cost = performance.now() - start
			if (first !== target) {
				throw new Error([scenario, size, trace, 'first query'].join(' '))
			}

			let samples = Math.min(points.length, Math.max(1, Math.ceil(12 / cost)))
			let cursor = 0

			/** Verify the returned element for each position, including null misses. */
			function batch() {
				for (let i = 0; i < samples; i++) {
					let point = points[cursor++ % points.length]
					if (renderer.hitTest(point) !== target) {
						throw new Error([scenario, size, trace, point.x, point.y].join(' '))
					}
				}
			}

			batch()
			let times = []
			for (let i = 0; i < ROUNDS; i++) {
				times.push(measure(batch, samples))
			}
			let {nativeTests, geometryTests} = countTests(batch, samples)
			if (setup === overlap && nativeTests !== 0) {
				throw new Error('Primitive probes should skip native fill tests away from the boundary')
			}
			if ((setup === stroke || setup === smooth || setup === stacked || setup === connectors) && !geometryTests) {
				throw new Error(scenario + ' skipped geometry stroke testing')
			}
			rows.push({scenario, size, trace, nativeTests, geometryTests, hitUs: median(times)})
		}
		await fetch('/metrics', {method: 'POST', body: JSON.stringify(rows)})
	}
	finally {
		scene.dispose()
	}
}


/** Instrument only the untimed verification pass and restore the browser methods immediately. */
function countTests(batch, samples) {
	let proto = CanvasRenderingContext2D.prototype
	let originals = new Map()
	let originalStroke = CurvePath.prototype.isPointInStroke
	let count = 0
	let geometry = 0
	try {
		CurvePath.prototype.isPointInStroke = function(...args) {
			geometry++
			return originalStroke.apply(this, args)
		}
		for (let key of ['isPointInPath', 'isPointInStroke']) {
			let original = proto[key]
			originals.set(key, original)
			proto[key] = function(...args) {
				count++
				return original.apply(this, args)
			}
		}
		batch()
		return {nativeTests: count / samples, geometryTests: geometry / samples}
	}
	finally {
		CurvePath.prototype.isPointInStroke = originalStroke
		for (let [key, original] of originals) {
			proto[key] = original
		}
	}
}


let results = []
for (let count of [1000, 10000]) {
	for (let tree of ['rows', 'flat', 'shuffled']) {
		results.push(...await benchmark(count, tree))
	}
}
await fetch('/metrics', {method: 'POST', body: JSON.stringify(results)})
await benchmarkGeometry()
