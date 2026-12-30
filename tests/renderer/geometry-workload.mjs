import {Box, Matrix} from 'ff-kit'
import {UpdateQueue} from 'lupos'
import {CanvasRenderer, SVGRenderer, CubicBezier, Line, PaintComponent, PaintElement, PaintGroup, PaintNode, PaintScene, PaintProjectionRange, PaintTemplateSlot, Rect} from 'lupos.paint'


/** Keep timing and instrumentation separate to avoid distorting optimized methods. */
const WARMUP = 20
const SAMPLES = 100
const COUNTERS = {}
let counting = false
let pass = 1


/** Measure retained connectors without waiting for a new animation frame per change. */
export async function createWorkload(count, renderer = null, depth = 0, variant = 'plain') {
	let grid = variant.endsWith('Grid')
	if (grid) {
		variant = variant.slice(0, -4)
	}

	if (variant === 'canvas' || variant === 'svg') {
		let Type = variant === 'canvas' ? CanvasRenderer : SVGRenderer
		renderer = new Type(undefined, {width: 800, height: 400, pixelRatio: 1})
	}

	let scene = renderer ? new PaintScene(renderer) : new PaintScene()
	let sources = []
	let renders = 0

	/** Each connector subscribes only to its own pair of endpoints. */
	class Connector extends PaintComponent {

		/** Retain the same primitive throughout the benchmark. */
		line = variant === 'curve' ? new CubicBezier()
			: variant === 'bezier' ? new CubicBezier(0, 0, 0, 0, 6, 12, 9, -8)
			: new Line()

		/** The read-only control retains its initial geometry. */
		initialized = false

		/** Read both endpoints before changing the line. */
		render() {
			renders++
			if (variant === 'static') {
				this.line.x1 = 4
				this.line.x2 = 10
				return this.line
			}

			let a = this.start.getBoxRelativeTo(this)
			let b = this.end.getBoxRelativeTo(this)
			if (!a || !b) {
				return null
			}

			if (variant === 'reads' && this.initialized) {
				return this.line
			}
			this.initialized = true

			if ((variant === 'endpoints' || variant === 'combined') && this.line.setEndpoints) {
				this.line.setEndpoints(a.x + a.width, 0, b.x, 0)
			}
			else {
				this.line.x1 = a.x + a.width
				this.line.x2 = b.x
			}
			return this.line
		}
	}

	let parent = scene.root
	for (let i = 0; i < depth; i++) {
		let group = new PaintGroup()
		parent.append(group)
		parent = group
	}

	if (variant === 'affine') {
		parent.transform = new Matrix(1.25, 0.5, -0.5, 1.25, 10, 4)
	}

	let shared = variant === 'shared' ? new Rect(4, 4) : null
	if (shared) {
		parent.append(shared)
	}

	for (let i = 0; i < count; i++) {
		let link = new Connector()
		link.start = shared ?? new Rect(4, 4)
		link.end = new Rect(4, 4)
		if (grid) {
			// Spread all endpoints before even the first single-pair sample.
			let x = gridX(i)
			let y = gridY(i)
			link.transform = Matrix.i().translate(x, y)
			link.start.transform = Matrix.i().translate(x, y)
			link.end.transform = Matrix.i().translate(x + 10, y)
		}
		else {
			link.end.transform = Matrix.i().translate(10, 0)
		}

		sources.push(link.start, link.end)
		if (shared) {
			parent.append(link.end, link)
		}
		else {
			parent.append(link.start, link.end, link)
		}
		scene.connectComponent(link)
	}

	await scene.untilRendered()
	let step = 0
	let prepared = variant === 'prepared'
		? [1, 2].map(x => [Matrix.i().translate(x, 0), Matrix.i().translate(x + 10, 0)])
		: null

	let order = Array.from({length: count}, (_, i) => i)
	if (variant === 'reverse') {
		order.reverse()
	}
	else if (variant === 'shuffled') {
		for (let i = count - 1; i > 0; i--) {
			let j = (i * 713 + 41) % (i + 1)
			let previous = order[i]
			order[i] = order[j]
			order[j] = previous
		}
	}

	/** Use a bounded displacement so both endpoints stay visible. */
	function move(pair, x) {
		let y = 0
		if (grid) {
			x += gridX(pair)
			y = gridY(pair)
		}

		if ((variant === 'translation' || variant === 'combined') && sources[0].setTranslation) {
			sources[pair * 2].setTranslation(x, 0)
			sources[pair * 2 + 1].setTranslation(x + 10, 0)
			return
		}
		if (prepared) {
			let [start, end] = prepared[x - 1]
			sources[pair * 2].transform = start
			sources[pair * 2 + 1].transform = end
			return
		}
		if (!shared || pair === 0) {
			sources[pair * 2].transform = Matrix.i().translate(x, y)
		}
		if (variant !== 'one') {
			let offset = variant === 'independent' ? -x : x
			sources[pair * 2 + 1].transform = Matrix.i().translate(offset + 10, y)
		}
	}

	let operations = {
		style: [0, x => {
			sources[0].fill = x === 1 ? 'blue' : 'red'
		}],
		pair: [1, x => move(0, x)],
		scattered: [10, x => {
			for (let i = 0; i < 10; i++) {
				move(i * count / 10, x)
			}
		}],
		dense: [variant === 'static' ? 0 : count, x => {
			for (let i = 0; i < count; i++) {
				move(order[i], x)
			}
		}],
		reorder: [0, () => parent.append(parent.firstChild)],
	}

	/** Start inside the queue and measure through settled presentation. */
	async function run(operation, size, warmup = 0) {
		let [expected, change] = operations[operation]
		let samples = []
		await new Promise((resolve, reject) => {
			let index = 0

			/** Chain samples in the same queue, excluding frame-clock latency. */
			function next() {
				renders = 0
				if (counting) {
					pass = 1
					for (let key in COUNTERS) {
						if (COUNTERS[key] !== null) {
							COUNTERS[key] = 0
						}
					}
				}
				let start = performance.now()
				try {
					change(++step % 2 + 1)
				}
				catch (error) {
					reject(error)
					return
				}

				scene.untilRendered().then(() => {
					let elapsed = performance.now() - start
					if (renders !== expected) {
						reject(new Error(operation + ' rendered ' + renders + ' connectors, expected ' + expected))
						return
					}
					if (index >= warmup) {
						samples.push(elapsed)
					}
					index++
					if (samples.length < size) {
						UpdateQueue.whenComplete(next)
					}
					else {
						resolve()
					}
				}, reject)
			}

			UpdateQueue.whenComplete(next)
		})

		return samples
	}

	return {run, operations, scene, Connector, dispose() {
		scene.dispose()
		if (variant === 'canvas' || variant === 'svg') {
			renderer.remove()
		}
	}}
}


/** Distribute 1,000 links over the same 800 by 400 viewport. */
function gridX(index) {
	return index % 40 * 20
}


/** Each row leaves space for the stroke and damage expansion. */
function gridY(index) {
	return Math.floor(index / 40) * 16
}


/** Instrument one additional batch after timing. Each measured interval includes nested work. */
export async function timeStages(workload, size) {
	let updater = workload.scene.$updater
	let stages = {}
	let stagePass = 1
	let restore = []

	/** Only wrap pass-level operations to keep clock reads out of the per-node loops. */
	function time(owner, method, key) {
		let original = owner[method]
		owner[method] = function(...args) {
			if (key === 'move') {
				stagePass = 1
			}
			let name = key === 'move' || key === 'present' ? key : key + stagePass
			let start = performance.now()
			let value = original.apply(this, args)
			stages[name] = (stages[name] ?? 0) + performance.now() - start

			if (key === 'publish') {
				stagePass++
			}
			return value
		}
		restore.push(() => owner[method] = original)
	}

	for (let name of ['update', 'updateBounds', 'updateWorld']) {
		time(updater.layout, name, name)
	}
	time(workload.operations.dense, 1, 'move')
	time(updater.geometry, 'publish', 'publish')
	time(updater.presentation, 'present', 'present')

	try {
		let samples = await workload.run('dense', size)
		let total = samples.reduce((a, b) => a + b, 0)
		stages.queueAndOther = total - Object.values(stages).reduce((a, b) => a + b, 0)
		for (let key in stages) {
			stages[key] = +(stages[key] / size).toFixed(3)
		}
		return stages
	}
	finally {
		for (let reset of restore) {
			reset()
		}
	}
}


/** Run all mutations on the same retained scene. */
export async function benchmark(count, renderer = null, instrument = false) {
	let workload = await createWorkload(count, renderer)
	let rows = []
	for (let [operation, [renders]] of Object.entries(workload.operations)) {
		let samples = await workload.run(operation, instrument ? 2 : SAMPLES, instrument ? 0 : WARMUP)
		samples.sort((a, b) => a - b)
		let target = renderer?.constructor.name ?? 'scene'
		let row = {target, count, operation, renders}
		if (instrument) {
			Object.assign(row, COUNTERS)
		}
		else {
			row.medianMs = +((samples[SAMPLES / 2 - 1] + samples[SAMPLES / 2]) / 2).toFixed(3)
			row.p95Ms = +samples[Math.ceil(SAMPLES * 0.95) - 1].toFixed(3)
		}
		rows.push(row)
	}

	workload.dispose()
	renderer?.remove()
	return rows
}


/** Count actual calls on an independent untimed run, restoring all prototypes afterwards. */
export async function countWork(counts, views = false) {
	let restore = []

	/** Count top-level measurements, final extents and box transformations. */
	function wrap(owner, method, key) {
		COUNTERS[key] = 0
		if (typeof owner[method] !== 'function') {
			COUNTERS[key] = null
			return
		}
		let own = Object.hasOwn(owner, method)
		let original = owner[method]
		owner[method] = function(...args) {
			COUNTERS[key]++
			if (key === 'records') {
				let name = 'record_' + args[1]
				COUNTERS[name] = (COUNTERS[name] ?? 0) + 1
			}

			if (key === 'measure' || key === 'bounds' || key === 'arrange' || key === 'notifications' || key === 'marks') {
				let name = key + pass
				COUNTERS[name] = (COUNTERS[name] ?? 0) + 1
			}
			let result = original.apply(this, args)
			if (key === 'publish') {
				pass++
			}
			return result
		}
		restore.push(() => {
			if (own) {
				owner[method] = original
			}
			else {
				delete owner[method]
			}
		})
	}

	wrap(PaintElement.prototype, '$measure', 'measure')
	wrap(PaintElement.prototype, '$updateBounds', 'bounds')
	wrap(PaintGroup.prototype, '$updateBounds', 'bounds')
	wrap(Matrix.prototype, 'transformBox', 'boxes')
	wrap(Box.prototype, 'unionTransformedBoxSelf', 'inPlace')
	wrap(Matrix.prototype, 'tryInverse', 'inversions')
	wrap(Matrix.prototype, 'clone', 'clones')
	wrap(PaintGroup.prototype, '$arrange', 'arrange')
	wrap(PaintNode, PaintNode.$compareTreeOrder ? '$compareTreeOrder' : 'compareTreeOrder', 'comparisons')
	wrap(PaintElement.prototype, 'invalidate', 'invalidations')
	wrap(Line.prototype, 'createSource', 'linePaths')
	wrap(Line.prototype, 'invalidateSource', 'sourceWrites')
	wrap(Line.prototype, 'invalidateGeometry', 'sourceResets')
	wrap(UpdateQueue, 'enqueue', 'enqueue')
	wrap(UpdateQueue, 'whenComplete', 'completion')
	if (views) {
		for (let name of ['getAttribute', 'setAttribute', 'removeAttribute']) {
			wrap(Element.prototype, name, name)
		}
		for (let name of ['setTransform', 'save', 'restore', 'fill', 'fillRect', 'stroke', 'setLineDash']) {
			wrap(CanvasRenderingContext2D.prototype, name, name)
		}
	}
	wrap(PaintGroup.prototype, '$invalidateChildBlock', 'blockInvalidations')
	wrap(Matrix.prototype, 'preMultiplySelf', 'preMultiply')
	wrap(PaintTemplateSlot.prototype, 'resolve', 'resolve')
	wrap(PaintTemplateSlot.prototype, 'release', 'release')
	wrap(PaintProjectionRange.prototype, 'replace', 'replace')

	let scene = new PaintScene()
	let geometry = Object.getPrototypeOf(scene.$updater.geometry)
	wrap(Object.getPrototypeOf(scene.$updater.presentation), 'mark', 'marks')
	scene.dispose()
	wrap(geometry, 'publish', 'publish')
	wrap(geometry, 'record', 'records')
	wrap(geometry, 'notify', 'notifications')
	counting = true
	let rows = []
	try {
		for (let count of counts) {
			rows.push(...await benchmark(count, null, true))
			if (views) {
				for (let Type of [CanvasRenderer, SVGRenderer]) {
					let renderer = new Type(undefined, {width: 120, height: 60, pixelRatio: 1})
					rows.push(...await benchmark(count, renderer, true))
				}
			}
		}
	}
	finally {
		counting = false
		for (let reset of restore) {
			reset()
		}
	}
	return rows
}
