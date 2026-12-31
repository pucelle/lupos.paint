# lupos.paint

Build interactive 2D graphics in TypeScript with [Lupos](https://github.com/pucelle/lupos).
Draw the same scene in an SVG diagram and a Canvas minimap. Each view has its own camera, and both share layout and updates.

**In development** · [Reference](REFERENCE.md) · [Build and test](#build-and-test)

## Draw a shape

In a browser ES module, create a renderer, attach it to the page and mount a shape.
This example uses the JavaScript API directly.

```js
import {PaintScene, Rect, SVGRenderer} from 'lupos.paint'

let renderer = new SVGRenderer(undefined, {width: 240, height: 48})
renderer.appendTo(document.body)

let scene = new PaintScene(renderer)
let bar = new Rect(160, 24, 'teal')
bar.rx = 6
bar.setTranslation(12, 12)
scene.mount(bar)
await scene.untilRendered()
```

Change `bar.width` to update the shape in place. Paint batches changes into a frame.
Use `await renderer.exportString()` to get the SVG. For tests without a DOM, use `MemoryRenderer` with a frame clock.

## Make it interactive

Compile this TypeScript example with `luc -e`. The Lupos compiler turns `paint` templates into scene updates.
Running an uncompiled template throws an error.

Click the bar to cycle through 25%, 50%, 75% and 100%.

```ts
import {CanvasRenderer, PaintComponent, type PaintRenderResult, PaintScene, Rect, Row, Text, paint} from 'lupos.paint'


/** A progress bar with a label that follows its width. */
class Progress extends PaintComponent {

	/** The percentage shown by the bar and label. */
	private percent = 25

	/** Advances to the next quarter. */
	private advance() {
		this.percent = this.percent % 100 + 25
	}

	/** Places the label beside the bar. */
	protected override render(): PaintRenderResult {
		return paint`
			<Row .gap=${8} .alignItems="center">
				<Rect .width=${this.percent * 2} .height=${24}
					.fill="teal" .rx=${6} @click=${this.advance} />
				<Text>${this.percent}%</Text>
			</Row>
		`
	}
}


let renderer = new CanvasRenderer(undefined, {width: 280, height: 40, interactable: true})
renderer.appendTo(document.body)

let scene = new PaintScene(renderer)
scene.mount(new Progress())
```

Tags refer to imported or local classes. A dot sets a property and `@` binds an event.
When `percent` changes, Paint updates the bar and label in place.

When you finish, call `scene.dispose()` to release the scene and `renderer.remove()` to remove its host.

## Explore the API

| Task | Guide |
| --- | --- |
| Build components | [Events and references](REFERENCE.md#references-events-and-property-bags) · [Keyed lists](REFERENCE.md#conditions-and-repeated-children) · [Slots](REFERENCE.md#default-slot) · [Async content](REFERENCE.md#promise-content) |
| Draw and arrange elements | [Shapes and paths](REFERENCE.md#shapes-and-paths) · [Layout](REFERENCE.md#layout-components) · [Images and text](REFERENCE.md#images-and-text) · [Gradients and masks](REFERENCE.md#paint-resources) |
| Connect and animate nodes | [Reactive geometry](REFERENCE.md#observing-geometry) · [Transitions](REFERENCE.md#transitions) · [Component lifecycle](REFERENCE.md#tree-and-component-lifetime) |
| Build an editor | [Pan, zoom and drag](REFERENCE.md#view-controls) · [Touch gestures](REFERENCE.md#touch-gestures) · [Undo and redo](REFERENCE.md#document-edits-and-history) |
| Render and export | [Multiple views](REFERENCE.md#multiple-renderers) · [SVG export](REFERENCE.md#svg-export) · [Canvas](REFERENCE.md#canvas-rendering) · [Custom renderers](REFERENCE.md#direct-rendering) |

## Build and test

For a source checkout, build the matching Lupos CLI and web runtime first. Run these commands from the Paint package root.

| Command | Purpose |
| --- | --- |
| `npm run build` | Compile ES modules and declarations into `out/` |
| `npm run test:types` | Type-check the library and tests |
| `npm test` | Compile and run the Vitest suite |
| `npm run test:browser` | Run Chromium integration and pixel tests |

Set `CHROME_PATH` if Chromium is installed outside the standard locations.
See [Benchmarks](REFERENCE.md#benchmarks) to compare builds.

## License

MIT
