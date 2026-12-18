import {Matrix} from 'ff-kit'
import {CanvasRenderer, CurvePathGroup, PaintScene, Path} from 'lupos.paint'
import {createCanvasPath} from '/paint/renderer/canvas/helpers/path.js'


/** Compare real Canvas picking with a separately styled native stroke in local coordinates. */
async function testStrokes() {
	let renderer = new CanvasRenderer(undefined, {width: 160, height: 140, pixelRatio: 2})
	let scene = new PaintScene(renderer)
	let shape = new Path(CurvePathGroup.fromSVGPathD('M20 20 H60 V60 H20 Z M80 30 H110'), null)
	shape.transform = Matrix.i().translate(8, 10)
	shape.stroke = 'black'
	shape.strokeWidth = 8
	scene.root.append(shape)

	let context = document.createElement('canvas').getContext('2d')
	let proto = CanvasRenderingContext2D.prototype
	let original = proto.isPointInStroke
	let nativeCalls = 0

	/** Ignore the reference context and count native calls made by the renderer. */
	proto.isPointInStroke = function(...args) {
		if (this !== context) {
			nativeCalls++
		}
		return original.apply(this, args)
	}

	try {
		let native = createCanvasPath(shape.path)
		context.lineWidth = shape.strokeWidth
		for (let cap of ['butt', 'square', 'round']) {
			shape.strokeLineCap = context.lineCap = cap
			for (let [join, limit] of [['round', 10], ['bevel', 10], ['miter', 1], ['miter', 10]]) {
				shape.strokeLineJoin = context.lineJoin = join
				shape.strokeMiterLimit = context.miterLimit = limit
				for (let [pattern, phase] of [[[], 0], [[11, 6], 2], [[7, 6, 5], -3]]) {
					shape.strokeDashArray = pattern
					shape.strokeDashOffset = context.lineDashOffset = phase
					context.setLineDash(pattern)
					await scene.untilRendered()

					// Offset the grid away from exact stroke boundaries.
					for (let y = 15.31; y < 66; y += 2) {
						for (let x = 14.23; x < 116; x += 2) {
							let expected = context.isPointInStroke(native, x, y)
							let actual = renderer.hitTest({x: x + 8, y: y + 10}) === shape
							if (actual !== expected) {
								throw new Error(['Stroke mismatch', cap, join, limit, pattern, phase, x, y, expected].join(' '))
							}
						}
					}
				}
			}
		}
		if (nativeCalls) {
			throw new Error('Linear strokes used native picking')
		}

		shape.path = CurvePathGroup.fromSVGPathD('M20 20 Q60 80 100 20')
		shape.strokeDashArray = [8, 6]
		await scene.untilRendered()
		renderer.hitTest({x: 68, y: 60})
		if (nativeCalls !== 1) {
			throw new Error('Dashed curve did not use native stroke placement')
		}

		shape.strokeDashArray = []
		shape.reshape = {partial: [0, 0.5]}
		await scene.untilRendered()
		if (renderer.hitTest({x: 68, y: 60}) !== shape || renderer.hitTest({x: 108, y: 30}) || nativeCalls !== 1) {
			throw new Error('Solid curve did not use the visible centerline')
		}

		shape.reshape = null
		shape.path = CurvePathGroup.fromSVGPathD('M20 20 H60 M30 70 A30 10 0 0 1 90 70')
		await scene.untilRendered()
		if (renderer.hitTest({x: 68, y: 70}) !== shape || nativeCalls !== 2) {
			throw new Error('Elliptical subpath did not use the native compound stroke')
		}
	}
	finally {
		proto.isPointInStroke = original
		scene.dispose()
	}
}


await testStrokes()
