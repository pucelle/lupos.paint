import {Matrix} from 'ff-kit'
import {CanvasRenderer, Circle, Ellipse, PaintComment, PaintGroup, PaintScene, Rect, SVGRenderer} from 'lupos.paint'
import {primitivePath} from '/paint/renderer/canvas/helpers/path.js'


/** Compares calculated fill hits with Chromium's winding tests after translating each shape. */
async function testFills() {
	let renderer = new CanvasRenderer(undefined, {width: 160, height: 160})
	let scene = new PaintScene(renderer)
	let context = document.createElement('canvas').getContext('2d')
	let ellipse = new Ellipse(42, 19)
	ellipse.xAxisAngle = Math.PI / 5
	let rounded = new Rect(64, 56)
	rounded.rx = 18
	rounded.ry = 12

	for (let shape of [new Rect(62, 62), rounded, new Circle(40), ellipse]) {
		shape.transform = Matrix.i().translate(72, 72)
		scene.mount(shape)
		await scene.untilRendered()
		let path = primitivePath(shape)
		for (let x = -44; x <= 68; x += 2) {
			for (let y = -44; y <= 68; y += 2) {
				let expected = context.isPointInPath(path, x, y)
				let actual = renderer.hitTest({x: x + 72, y: y + 72}) === shape
				if (actual !== expected) {
					throw new Error(shape.constructor.name + ' fill mismatch at ' + [x, y])
				}
			}
		}
		shape.remove()
	}
	scene.dispose()
}


/** Checks front-to-back hit order across blocks as children change. */
async function testBlocks() {
	let renderer = new CanvasRenderer(undefined, {width: 800, height: 100})
	let scene = new PaintScene(renderer)
	let nodes = Array.from({length: 301}, (_, i) => {
		let rect = new Rect(1, 6)
		rect.transform = Matrix.i().translate(2 * i, 0)
		return rect
	})
	let group = new PaintGroup()
	group.append(...nodes)
	group.insertBefore(new PaintComment(), nodes[13])
	scene.mount(group)

	/** Checks which element the point hits after a batch of edits. */
	async function check(x, y, target) {
		await scene.untilRendered()
		if (renderer.hitTest({x, y}) !== target) {
			throw new Error('Unexpected sibling hit at ' + [x, y])
		}
	}

	await check(600.5, 3, nodes[300])
	nodes[10].transform = Matrix.i().translate(15, 20)
	nodes[250].transform = Matrix.i().translate(15, 20)
	await check(15.5, 22, nodes[250])
	await check(500.5, 3, null)
	group.appendChild(nodes[10])
	await check(15.5, 22, nodes[10])
	nodes[10].remove()
	await check(15.5, 22, nodes[250])
	group.transform = Matrix.i().translate(40, 10)
	await check(55.5, 32, nodes[250])
	group.replaceChildren(nodes.slice(230))
	await check(55.5, 32, nodes[250])
	scene.dispose()
}


/** Tests indexed picking with a permutation that spreads each block across the scene. */
async function testGrid() {
	let renderer = new CanvasRenderer(undefined, {width: 640, height: 640, pixelRatio: 1, culling: true})
	let scene = new PaintScene(renderer)
	let group = new PaintGroup()
	let nodes = Array.from({length: 400}, (_, i) => {
		let slot = i * 137 % 400
		let rect = new Rect(8, 8)
		rect.transform = Matrix.i().translate(slot % 20 * 32 - 4, Math.floor(slot / 20) * 32 - 4)
		return rect
	})
	group.append(...nodes)
	scene.mount(group)
	await scene.untilRendered()

	/** Checks the exact target before and after the hit grid becomes active. */
	function check(x, y, expected) {
		if (renderer.hitTest({x, y}) !== expected) {
			throw new Error('Unexpected grid hit at ' + [x, y])
		}
	}

	for (let i = 0; i < 8; i++) {
		check(301, 301, null)
	}
	for (let [i, node] of nodes.entries()) {
		let slot = i * 137 % 400
		check(slot % 20 * 32, Math.floor(slot / 20) * 32, node)
	}

	/** Returns the current grid so a fallback scan cannot hide stale cell membership. */
	function getGrid() {
		let tester = renderer.tester
		return tester.grids.get(tester.bounds.getBlocks(group))
	}

	let grid = getGrid()
	if (!grid?.at) {
		throw new Error('Expensive misses did not activate the hit grid')
	}

	nodes[100].transform = Matrix.i().translate(300, 300)
	await scene.untilRendered()
	nodes[30].transform = Matrix.i().translate(300, 300)
	await scene.untilRendered()
	check(301, 301, nodes[100])
	check(320, 160, null)
	check(0, 160, null)

	nodes[100].visible = false
	await scene.untilRendered()
	check(301, 301, nodes[30])
	nodes[100].visible = true
	await scene.untilRendered()
	check(301, 301, nodes[100])
	if (getGrid() !== grid) {
		throw new Error('Local edits discarded the grid')
	}

	// A disabled foreground sibling still paints in front after the viewport moves.
	nodes[30].fill = 'blue'
	nodes[100].fill = 'red'
	nodes[100].disabled = true
	renderer.viewport.transform = Matrix.i().translate(-250, -250)
	await scene.untilRendered()
	check(51, 51, nodes[30])
	let pixel = renderer.el.getContext('2d').getImageData(51, 51, 1, 1).data
	if (pixel[0] !== 255 || pixel[2] !== 0 || pixel[3] !== 255) {
		throw new Error('Picking changed the paint order')
	}

	let snapshot = await renderer.exportCanvas({useViewport: true, pixelRatio: 1})
	if (snapshot.toDataURL() !== renderer.el.toDataURL()) {
		throw new Error('Culled frame differs from viewport export')
	}

	// Pan across the origin to test a cell with a negative index.
	renderer.viewport.transform = Matrix.i().translate(16, 16)
	await scene.untilRendered()
	check(13, 13, nodes[0])
	if (getGrid() !== grid) {
		throw new Error('Panning rebuilt the scene grid')
	}

	nodes[100].disabled = false
	renderer.viewport.transform = Matrix.i()
	group.appendChild(nodes[30])
	await scene.untilRendered()
	check(301, 301, nodes[30])
	if (getGrid() === grid) {
		throw new Error('Structural edit retained old indices')
	}

	// Rebuild the grid before adding a child wide enough to exceed the cell limit.
	for (let i = 0; i < 8; i++) {
		check(275, 275, null)
	}
	if (!getGrid()?.at) {
		throw new Error('Reordered group did not rebuild its grid')
	}
	nodes[30].width = 600
	await scene.untilRendered()
	check(590, 301, nodes[30])
	if (getGrid() !== null) {
		throw new Error('Oversized child did not restore block traversal')
	}
	scene.dispose()
}


/** Keeps an invisible stroke target reachable when only its edge enters the viewport. */
async function testStrokeCulling() {
	let options = {width: 100, height: 80, interactable: true}
	let svg = new SVGRenderer(undefined, options)
	let canvas = new CanvasRenderer(undefined, options)
	let scene = new PaintScene([svg, canvas])
	svg.el.style.cssText = 'position:fixed;top:0;left:0;z-index:9000'
	svg.appendTo(document.body)

	let rect = new Rect(30, 40)
	rect.transform = Matrix.i().translate(-32, 10)
	rect.strokeWidth = 18
	scene.mount(rect)

	for (let mode of ['auto', 'stroke', 'auto']) {
		rect.hitTestMode = mode
		await scene.untilRendered()

		for (let renderer of [svg, canvas]) {
			let hit = renderer.hitTest({x: 4, y: 26})
			if ((hit === rect) !== (mode === 'stroke')) {
				throw new Error('Incorrect edge hit in ' + mode + ' mode')
			}
		}
	}

	scene.dispose()
	svg.remove()
}


await testStrokeCulling()
await testFills()
await testBlocks()
await testGrid()
