import {Point} from 'ff-kit'
import {CurvePath, CurvePathGroup} from 'lupos.paint'
import {createCanvasPath} from '/paint/renderer/canvas/helpers/path.js'
import {contour, measure, median, ROUNDS} from './benchmark-helpers.mjs'


/** The two-argument geometry query uses round caps and joins. */
const WIDTH = 4
const POINTS = 32


/** Compare the two public point queries after geometry and native path construction. */
async function benchmarkStrokes() {
	let context = document.createElement('canvas').getContext('2d')
	context.lineWidth = WIDTH
	context.lineCap = 'round'
	context.lineJoin = 'round'
	let times = []
	let accuracy = []

	for (let [shape, path, curves, miss] of fixtures()) {
		let native = createCanvasPath(path)
		let browser = point => context.isPointInStroke(native, point.x, point.y)
		let geometry = point => path.isPointInStroke(point, WIDTH)
		let hits = []
		let misses = []
		for (let i = 0; i < POINTS; i++) {
			let curve = curves[Math.floor((i + 0.5) * curves.length / POINTS)]

			// Avoid measuring only the library's cached samples at multiples of 1/12.
			let t = ((i * 19) % POINTS + 0.5) / POINTS
			hits.push(curve.pointAt(t))
			misses.push(new Point(miss.x + i % 8, miss.y + Math.floor(i / 8)))
		}

		times.push(compare(shape, 'hit', hits, browser, geometry))
		times.push(compare(shape, 'miss', misses, browser, geometry))
		accuracy.push(compareEdges(shape, curves, browser, geometry))
	}

	for (let rows of [times, accuracy]) {
		await fetch('/metrics', {method: 'POST', body: JSON.stringify(rows)})
	}

	if (times.some(row => row.geometryErrors) || accuracy.some(row => row.geometryCenterMiss || row.incorrect)) {
		throw new Error('Geometry stroke queries failed independent checks.')
	}
}


/** Misses are inside each path's overall bounds, away from the centerline. */
function* fixtures() {
	let corner = new Point(32, 200)
	for (let type of ['line', 'quadratic', 'cubic']) {
		let path = new CurvePath()
		path.moveTo(16, 16)
		if (type === 'line') {
			path.lineTo(240, 240)
		}
		else if (type === 'quadratic') {
			path.quadraticBezierTo(240, 240, 200, 32)
		}
		else {
			path.cubicBezierTo(240, 240, 128, 20, 128, 236)
		}
		yield [type, path, path.curves, corner]
	}

	for (let count of [32, 128, 512]) {
		for (let amplitude of [0, 12]) {
			let path = contour(count, 100, amplitude)
			let name = amplitude ? 'wavy' : 'smooth'
			yield [name + ' ' + count, path, path.curves, new Point(128, 128)]
		}
	}

	let paths = []
	for (let i = 0; i < 512; i++) {
		let offset = 20 + 180 * i / 512
		let path = new CurvePath()
		path.moveTo(16, 16)
		path.cubicBezierTo(240, 240, 128, offset, 128, 256 - offset)
		paths.push(path)
	}
	yield ['group 512', CurvePathGroup.fromCurvePaths(paths), paths.map(path => path.curves[0]), corner]
}


/** Alternate execution order. Consume every result so both methods perform the full batch. */
function compare(shape, trace, points, browser, geometry) {
	let expected = trace === 'hit' ? points.length : 0
	let methods = [browser, geometry].map(test => {
		let reference = points.filter(test).length
		let times = []

		/** Only point queries and identical result accounting are timed. */
		function batch() {
			let hits = 0
			for (let point of points) {
				hits += Number(test(point))
			}
			if (hits !== reference) {
				throw new Error([shape, trace, test.name, hits, 'expected stable count', reference].join(' '))
			}
		}

		batch()
		return {batch, times, errors: Math.abs(reference - expected)}
	})

	for (let round = 0; round < ROUNDS; round++) {
		for (let i of round % 2 ? [1, 0] : [0, 1]) {
			let {batch, times} = methods[i]
			times.push(measure(batch, points.length))
		}
	}

	let [canvasUs, geometryUs] = methods.map(method => median(method.times))
	return {
		shape, trace, canvasUs, geometryUs,
		canvasOverGeometry: Number((canvasUs / geometryUs).toFixed(2)),
		canvasErrors: methods[0].errors,
		geometryErrors: methods[1].errors,
	}
}


/** Probe both sides of the stroke independently of timing. Other nearby segments can also cover a probe. */
function compareEdges(shape, curves, browser, geometry) {
	let canvasCenterMiss = 0
	let geometryCenterMiss = 0
	let canvasOnly = 0
	let geometryOnly = 0
	let verified = 0
	let incorrect = 0
	let disagreements = [0, 0, 0]
	let samples = 0
	for (let i = 0; i < 64; i++) {
		let curve = curves[Math.floor(i * curves.length / 64)]
		let t = ((i * 37) % 64 + 0.5) / 64
		let point = curve.pointAt(t)
		canvasCenterMiss += Number(!browser(point))
		geometryCenterMiss += Number(!geometry(point))
		let normal = curve.normalAt(t, 1)

		for (let [index, margin] of [0.05, 0.25, 1].entries()) {
			for (let distance of [WIDTH / 2 - margin, WIDTH / 2 + margin]) {
				for (let sign of [-1, 1]) {
					let offset = sign * distance
					let p = new Point(point.x + normal.x * offset, point.y + normal.y * offset)
					let nativeHit = browser(p)
					let geometryHit = geometry(p)
					samples++
					if (nativeHit !== geometryHit) {
						let reference = checkProbe(curves, p)
						if (reference !== null) {
							verified++
							incorrect += Number(reference !== geometryHit)
						}

						disagreements[index]++
						canvasOnly += Number(nativeHit)
						geometryOnly += Number(geometryHit)
					}
				}
			}
		}
	}
	let [margin005, margin025, margin1] = disagreements
	return {
		shape, canvasCenterMiss, geometryCenterMiss,
		samples, canvasOnly, geometryOnly, margin005, margin025, margin1, verified, incorrect,
	}
}



/** Independently classify disputed probes by bounding the distance to each parameter interval.
 * The speed of a Bézier is bounded by its degree times the longest control polygon edge.
 */
function checkProbe(curves, point) {
	let uncertain = false
	for (let curve of curves) {
		let controls = [curve.startPoint, curve.controlPoint, curve.controlPoint1, curve.controlPoint2, curve.endPoint]
			.filter(Boolean)
		let speed = 0
		for (let i = 1; i < controls.length; i++) {
			speed = Math.max(speed, controls[i].distanceTo(controls[i - 1]))
		}

		let hit = checkInterval(curve, point, 0.5, 0.5, speed * (controls.length - 1))
		if (hit) {
			return true
		}
		uncertain ||= hit === null
	}
	return uncertain ? null : false
}


/** A sampled hit is conclusive. A miss must exclude every point on the interval. */
function checkInterval(curve, point, mid, half, speed) {
	let distance = curve.pointAt(mid).distanceTo(point)
	if (distance <= WIDTH / 2) {
		return true
	}
	if (distance - speed * half > WIDTH / 2) {
		return false
	}
	if (half < 1e-10) {
		return null
	}

	let step = half / 2
	let left = checkInterval(curve, point, mid - step, step, speed)
	if (left) {
		return true
	}
	let right = checkInterval(curve, point, mid + step, step, speed)
	return right || (left === null ? null : right)
}


await benchmarkStrokes()
