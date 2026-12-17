# lupos.paint - in development

**lupos.paint** is a component-based 2d paint system, it provides easy way to build scalable, efficient, rich-interactive SVG / Canvas / WebGL / WebGPU apps, like:

- Mind Map
- Flow Diagram
- Poster
- Video Effects
- Figma like
- Photoshop or After Effects

**lupos.paint** works at higher level than normal paint library, with it, your daily work is declaring components, decides which child components to include and assigns properties to them.


## Current build

The package exports a scene runtime, an in-memory renderer, vector shapes, images, text, paint resources, layout components, curves and transforms.
The tagged `paint` template and browser renderers are planned for later phases.

- Run `npm run build` to emit ES modules and declarations into `out`.
- Run `npm run test:types` to build the library and check the tests.
- Run `npm test` to compile the component tests with `luc` and run the full Vitest suite.

Path coordinate queries return the parameter `t` used by `pointAt(t)`.
Use `mapT2U(t)` when you need a fraction of total path length.

## Programmatic scenes

Compile the application with `luc -e` so Lupos tracks reads inside `render()` and writes to observed inputs.
Lupos schedules work with `requestAnimationFrame`. For Node tests, see the frame clock in `tests/core/setup.ts`.

```ts
import {MemoryRenderer, PaintComponent, PaintScene, Rect} from 'lupos.paint'


/** A bar that retains the same rectangle between renders. */
class Bar extends PaintComponent {

	/** Current length in scene units. */
	length = 10

	/** A primitive owned by this component. */
	readonly rect = new Rect(0, 8, 'teal')

	/** Apply the input before the child is first connected. */
	override render() {
		this.rect.width = this.length
		return this.rect
	}
}


let renderer = new MemoryRenderer()
let scene = new PaintScene(renderer)
let bar = new Bar()
scene.mount(bar)
await scene.untilRendered()

bar.length = 20
bar.length = 30
await scene.untilRendered()
console.log(renderer.items[0] === bar.rect, bar.rect.width) // true, 30

scene.dispose()
```

### Shapes and paths

`PaintGraphic` is a drawable leaf. Implement `measure()` for a custom graphic. Extend `Shape` for shared vector styling and implement `createPath()` for lazy curve generation. Existing custom graphics that called `super(fill)` can move to `Shape` or manage their own color.

```ts
import {Circle, CurvePath, Ellipse, LinearGradient, Path, Rect} from 'lupos.paint'


let gradient = new LinearGradient([
	{offset: 0, color: 'teal'},
	{offset: 1, color: 'navy'},
])
gradient.x2 = 100

let rect = new Rect(100, 40, gradient)
rect.rx = 6
rect.stroke = 'black'
rect.strokeWidth = 2

let circle = new Circle(20, gradient)
circle.cx = 40
let ellipse = new Ellipse(30, 15)
ellipse.xAxisAngle = Math.PI / 4

let curve = new CurvePath()
curve.moveTo(0, 0)
curve.lineTo(50, 0)
curve.lineTo(50, 30)

let path = new Path(curve, null)
path.stroke = 'teal'
path.reshape = {smooth: {radius: 5}}
```

- Set `fill` or `stroke` to a color, gradient, pattern or `null`. Both support separate opacity. Shapes also expose fill rule, caps, joins, miter limit and dash pattern.
- Geometry determines layout. `paintedBox` includes a basic half-stroke expansion for ordinary shapes. Sharp miters and projecting caps can extend beyond it.
- `getPath()` caches geometry. After editing a source curve in place, call `path.invalidateGeometry()`. Replace reshape options and dash arrays to update them.
- `Path` accepts a `CurvePath` or `CurvePathGroup`. `reshapedPath` applies partial extraction and smoothing. `renderPath` also applies variable-width stroking. A renderer can call `getRenderPath(viewScaling)` for its own scale. Paint a tapered outline with the stroke paint as a fill.

### Curve elements

`Line`, `Polyline`, `Polygon`, `Arc`, `EllipticalArc`, `QuadraticBezier` and `CubicBezier` extend `Path`. Each exposes its generated `path` for reading. Set geometry properties to change it. All seven support empty constructors and share the reshape and stroke settings above.

```ts
import {Arc, CubicBezier, EllipticalArc, Line, Polygon, Polyline, QuadraticBezier} from 'lupos.paint'


let points = [{x: 0, y: 0}, {x: 40, y: 0}, {x: 40, y: 20}]
let chain = new Polyline(points, 'teal')
chain.reshape = {smooth: {radius: 4}}
let triangle = new Polygon(points, 'navy')

let line = new Line(0, 0, 40, 20)
let arc = new Arc(0, 0, 40, 20, 30)
arc.largeArcFlag = 0
let rotated = new EllipticalArc(0, 0, 40, 20, 30, 15, Math.PI / 4)
let quadratic = new QuadraticBezier(0, 0, 40, 20, 20, 30)
let cubic = new CubicBezier(0, 0, 40, 20, 10, 30, 30, -10)
```

- Open curves default to a black stroke and no fill. A polygon closes automatically and defaults to a black fill. Assign a new `points` list or reassign it after editing. Polylines need two vertices and polygons need three.
- Single segments take `x1, y1, x2, y2` first. Bézier controls follow as `cx, cy` or `cx1, cy1, cx2, cy2`.
- Arcs take `r` or `rx, ry, xAxisAngle` (radians), then `largeArcFlag` and `clockwiseFlag`. Both flags default to `1`, matching `CurvePath`. Coincident endpoints produce no segment. Nonpositive radii produce a line. Small radii expand proportionally to reach both endpoints.
- Partial paths and smoothing reuse the original geometry. Variable-width stroking requires an open path.

### Layout components

`Flex`, `Row`, `Column`, `Stack` and `Contain` extend `Layout`, a `PaintComponent` that arranges its direct element children. A comment never consumes a slot or a gap. A hidden element keeps its slot.

```ts
import {Column, MemoryRenderer, PaintScene, Rect, Row, Text} from 'lupos.paint'


let scene = new PaintScene(new MemoryRenderer())
let column = new Column()
column.width = 320
column.padding = [12, 16]
column.gap = 8
column.alignItems = 'stretch'

let row = new Row()
row.gap = 8
row.alignItems = 'center'

let title = new Text('A title that can wrap onto several lines')
title.layout = {grow: 1, shrink: 1}
row.append(new Rect(24, 24), title)

let footer = new Rect(48, 16)
footer.layout = {alignSelf: 'end', shift: {x: 0, y: 2}}
column.append(row, footer)
scene.mount(column)
await scene.untilRendered()
console.log(title.lines.length, footer.worldBox)

scene.dispose()
```

A container's `width` and `height` include padding. Use `null` for automatic sizing. Both axes accept minimum and maximum limits. Spacing accepts a number or one to four numbers in CSS shorthand order.

Assign a child's `layout` property to tell its immediate parent how to place it. The `LayoutOptions` object is snapshotted. Replace it to update the options or assign `null` to restore defaults. It follows the element between parents. The previous parent's assigned size and offset are released on removal.

| Child option | Behavior |
|---|---|
| `margin` | Outer spacing in the parent's units |
| `minWidth`, `maxWidth`, `minHeight`, `maxHeight` | Limits on the slot. A zero minimum permits shrinking below natural content limits |
| `grow`, `shrink`, `basis` | Flex weights and initial main-axis size. Defaults are 0, 1 and the preferred size |
| `alignSelf` | Overrides the flex parent's `alignItems` |
| `position` | Stack offsets from `left`, `right`, `top` and `bottom`. Opposing edges allocate the space between them |
| `anchor` | An `ff-kit` direction or local point overriding `Stack.align` for this child |
| `shift` | A parent-space `{x, y}` translation after placement. Changes visual bounds without affecting sibling layout |

`Row` and `Column` are single-line flex containers. Use `direction` for row, column or either reverse direction. Reversal preserves drawing order. After margins and `gap`, flex distributes available space by growth factor or shrinks by the product of shrink factor and basis. Constrained items keep their size while the remaining items redistribute space. Use `justifyContent` for start, center, end, space-between, space-around or space-evenly. Cross-axis alignment supports start, center, end and stretch.

```ts
import {Direction} from 'ff-kit'
import {Circle, Image, Stack, Text} from 'lupos.paint'


let stack = new Stack()
stack.width = 160
stack.height = 100
stack.align = Direction.Center

let photo = new Image('/photo.png')
photo.fit = 'cover'
photo.layout = {position: {top: 0, right: 0, bottom: 0, left: 0}}

let title = new Text('Preview')
title.layout = {anchor: Direction.Bottom, shift: {x: 0, y: -2}}
let subtitle = new Text('Tap to open')
subtitle.layout = {anchor: Direction.Top}

let badge = new Circle(5)
badge.layout = {position: {top: 4, right: 4}}
stack.append(photo, title, subtitle, badge)
```

- `Stack.align` defaults to `Direction.TopLeft`. Ordinary children share one `alignedAnchorPoint` in stack coordinates. The stack measures the union of their bounds around their anchors, including margins, then aligns the union inside the padded content box. A child can supply a direction or a local `{x, y}` point through `layout.anchor`.
- Children with `layout.position` stay outside the anchor group and contribute no automatic size. Each axis uses its own insets, falling back to `Stack.align` when neither edge is set. All children retain their drawing order.
- `Contain` normalizes the union of transformed children into the padded box while preserving relative positions.

#### Measurement and reflow

- `intrinsicSizes` reports natural limits. Text uses the widest grapheme and the longest explicit line, including rich text font overrides. An automatic text height depends on the resolved width.
- `measureFor({maxWidth: 120})` offers up to 120 units. `measureFor(LayoutConstraints.exact(120, null))` requests 120 units and an automatic height. These queries leave displayed lines and placement untouched.
- `measuredBox` is the natural box. `layoutBox` is the resolved local footprint. `localBox` includes visual overflow. Fixed graphics retain their authored geometry within their slots. Rotated and skewed children use fixed transformed footprints.
- Rows allocate widths before wrapping text. Columns resolve child widths before collecting heights. A definite row height may establish an image's preferred width. When the row height comes from the text, stretching keeps the chosen image width. Use `fit` to control how the pixels occupy that box.
- A component can override the protected `layoutRoot` getter to delegate sizing to one direct child. Other children contribute to visual bounds. Custom layouts implement `measureContent()` and `arrangeContent()`. Use `invalidateArrangement()` for placement-only changes.

### Images and text

```ts
import {Image as PaintImage, PaintScene, RichText, Text} from 'lupos.paint'


let scene = new PaintScene()
let photo = new PaintImage('/photo.png', 120, 80)
photo.fit = 'cover'

let title = new Text('An example title')
title.fontSize = 18
title.width = 120
title.maxLines = 2

let note = new RichText([
	{text: 'Status '},
	{text: 'ready', color: 'teal', fontWeight: 'bold'},
])

scene.root.append(photo, title, note)
await photo.untilLoaded()
await scene.untilRendered()
scene.dispose()
```

- `Image` shares a decoded source by URL and loader while in use. Pass a custom loader as the fourth constructor argument. Set either dimension to `null` for automatic sizing. Read `placement.source` and `placement.destination` after loading to apply `fill`, `contain` or `cover`.
- `untilLoaded()` resolves to false for a failed, replaced or detached request. `scene.untilRendered()` waits for current layout and presentation. It does not wait for external downloads.
- Text uses browser canvas metrics when available. Other hosts use an approximate advance by default. Set `measurer` to supply host font metrics and call `invalidateText()` when a font becomes available.
- Read `lines` after layout. Each line has an alphabetic baseline `y` and positioned runs. Use `run.color ?? text.color` for each run. Width, height and `maxLines` control wrapping and ellipsis. A layout can call `child.setLayoutSize(width, height)` during arrangement without overwriting authored sizes.

### Paint resources

A `LinearGradient`, `RadialGradient`, `ClipPath`, `Mask` or `Pattern` can serve multiple elements and scenes. Assign `element.clipPath` or `element.mask` on a leaf or group. Replace gradient stops as a list. Call `clip.invalidate()` after editing its curve in place.

```ts
import {Circle, Mask, Pattern, Rect} from 'lupos.paint'


let tile = new Pattern(new Circle(4, 'teal'))
tile.width = 12
tile.height = 12
let panel = new Rect(200, 100, tile)
panel.mask = new Mask(new Rect(160, 80, 'white'))
```

`mask.content` and `pattern.content` are groups with their own layout. They connect on first use and disconnect on last release. Their children stay outside the main scene's bounds and drawing order. Nested resources must be acyclic.

Each drawing target can own a `PaintResourceCache`. Call `cache.get(resource, create)` to reuse a native handle until its resource version changes. Use `cache.delete(resource)` for unused entries and `cache.clear()` in the renderer's cleanup hook. The optional constructor callback releases native handles.

### Tree and component lifetime

Use `new PaintGroup()` for a container. The abstract `PaintNode` provides tree operations. A `PaintComment` is a structural anchor with optional diagnostic text. Only `PaintElement` and its subclasses have Lupos events, geometry and dirty flags.

```ts
import {PaintComment, PaintGroup, Rect} from 'lupos.paint'


let group = new PaintGroup()
let anchor = new PaintComment('slot')
group.append(anchor)
anchor.before(new Rect(20, 8))
console.log(group.childNodes.length, group.children.length) // 2, 1
```

- Compare `node.nodeType` with `PaintNodeType.Element` (1), `Group` (2), `Component` (4) or `Comment` (8) for the exact kind. For example, `node.nodeType === PaintNodeType.Group` matches plain groups only.
- Use `isElement()`, `isGroup()`, `isComponent()` and `isComment()` to narrow a `PaintNode` in TypeScript. `isGroup()` includes components. `isElement()` includes graphics, groups and components.
- Elements mix in tree operations, so `instanceof PaintNode` misses elements. Use `instanceof` for specific classes such as `Rect`.
- Use `childNodes`, `firstChild`, `lastChild`, `previousSibling` and `nextSibling` for structural positions. Layout uses `children`, which skips comments.
- Groups support `append`, `prepend`, `appendChild`, `insertBefore`, `removeChild` and `replaceChildren(array)`. A node can call `before`, `after`, `replaceWith` or `remove`. Moving within a scene preserves identity and connection.
- Editing only comments leaves layout and renderers idle.
- Return a node or an ordered array from `render()`. Return `null` to clear children or `undefined` to manage them manually.
- `onCreated` runs once. `onConnected` and `onWillDisconnect` run per connection. Each successful update calls `onUpdated` after child reconciliation, then fires `updated`. The first update also calls `onReady`. Call the superclass hook when overriding lifecycle methods with inherited observers.
- Wait for component content with `untilUpdated()`. Use `untilConnected()` or `untilWillDisconnect()` for the next connection or disconnection. The callback equivalents are `whenUpdated`, `whenConnected` and `whenWillDisconnect`. Wait for geometry and renderer output with `scene.untilRendered()`.
- Lupos manages fields initialized directly with `new` for classes implementing `Connectable`. Assign nested paint components in the constructor or create them in a factory so the scene owns their lifecycle. Primitive fields such as `new Rect()` can be initialized directly.
- Removing a subtree clears element event listeners and tracked render dependencies. Release external subscriptions in `onWillDisconnect`.
- In plain JavaScript, call `component.willUpdate()` after changing inputs. The built-in setters for rectangle size, fill, opacity and transform schedule work directly.

### Frame order

1. Components enqueue directly on the Lupos `UpdateQueue`. It coalesces repeated requests and processes pending components by creation ID (`iid`). Tree moves do not change this order.
2. After Lupos updates settle, dirty elements measure from the leaves up. Containers pass constraints down, receive resolved sizes back and commit allocations and offsets in parent-first order.
3. The scene updates affected bounds, world transforms and opacity. Replace `node.transform` to change its local matrix.
4. The attached renderers read the settled scene synchronously in attachment order. `scene.untilRendered()` waits for all passes and rejects on failure or unbounded feedback.

### Multiple renderers

One scene can draw to multiple targets. They share component updates, layout, world transforms and incremental changes.

```ts
let main = new MemoryRenderer()
let preview = new MemoryRenderer()
let scene = new PaintScene([main, preview])
scene.mount(new Rect(20, 10))
await scene.untilRendered()

scene.removeRenderer(preview)
scene.addRenderer(preview)
await scene.untilRendered()
scene.dispose()
```

- `scene.renderers` lists the active renderers in attachment order. Adding the same instance twice has no effect.
- `addRenderer(renderer)` schedules a full draw for that target. Renderers added together share a single traversal.
- `removeRenderer(renderer)` calls its `clear()` once. Removing a target before its turn skips that draw. Targets attached during a draw start on the next pass.
- `scene.renderer` returns the first target or `null`. Assigning a renderer selects it as the only target. Assigning `null` removes all targets.
- `scene.dispose()` disconnects the tree and clears every remaining renderer.

### Direct rendering

Implement `PaintRenderer.render(scene)` and `clear()`. A renderer reads live nodes, including custom subclasses, directly from the scene.

- `scene.walkElements()` yields the root, components, groups and graphics in preorder on demand. Use it for a full draw. `scene.walkNodes()` includes comment anchors for tree inspection. A `Rect` is a `PaintGraphic` leaf with `width`, `height`, `fill`, `worldTransform` and `worldOpacity`.
- `scene.dirtyNodes` maps affected elements to combined `PaintDirty` flags. Inside `render`, `node.dirty` gives the same flags for a mounted node. To draw a subset in tree order, use `[...scene.dirtyNodes.keys()].sort(PaintNode.compareTreeOrder)`.
- `scene.removedNodes` contains disconnected elements and their element descendants. Release resources by identity. A node may already belong to another scene.
- Each renderer receives `PaintDirty.All` for every mounted element on its first draw. Existing renderers continue to receive incremental changes.

| Change | Flags and work |
| --- | --- |
| Fill, stroke, color or resource revision | `Style` on the affected consumers |
| Width or height | `Geometry` on the graphic and `Layout` on affected ancestors. Fixed frames stop natural size propagation |
| Local transform | `Transform` throughout the subtree and `Layout` for measurement and ancestor bounds |
| Layout offset | `Transform` throughout the subtree and `Layout` for ancestor bounds, without remeasurement |
| Opacity | `Opacity` throughout the subtree |
| Visibility | `Visibility` throughout the subtree, preserving layout |
| Element list or order | `Structure` on affected parents and moved nodes, followed by layout |

Use `worldVisible` to skip invisible graphics. `disabled` and `cursor` provide local metadata for interactive renderers.

For custom properties, call `invalidate(flags)`, `invalidateLayout()` or `invalidatePaint()` when a value changes.
Changes made during `render` queue another pass. The change sets stay fixed during a pass, but node properties are live.
If a renderer throws, the others still run and `untilRendered()` rejects. Only failed targets retry their missed changes and removals on the next invalidation.

Each parent maintains sparse positions for its children. An insertion or move normally changes just the inserted child's position. If the gap runs out of space, the parent widens the crowded range just enough to restore spacing among nearby siblings. Descendants keep their positions when a branch moves.

The scene updater sorts only pending layout and world changes. Reading `MemoryRenderer.items` walks the current tree and returns visible graphics in drawing order. Its `frames` history stores renderer-local IDs for changed and removed graphics. Use `renderer.getGraphicId(graphic)` to match a graphic to its history. Only `PaintComponent` has a Lupos `iid`.


## Planned features

- High Performance benefit by **lupos**. In fact it normally has better performance for larger apps because of FrameBuffer-Reusing, Partial-Rendering and other Optimizations
- Auto Data Change Observing benefit by **lupos**, simpler codes than all other paint libraries
- Easy to Use, developers have no need to know Graphic Algorithms well (but better to know)
- Auto Resource Management, especially for texture or frame buffer in WebGL / WebGPU
- Powerful Geometry Core, make it possible to implement complex geometry features like Path Transition
- Transition System, imagine in a mindmap app, expanding a node like a branch grows
- Shader-Based Effects (only for WebGL / WebGPU renderers)


## Planned template examples

### 1. Mindmap:

```ts
class MindMap extends PaintComponent {
	data: MindMapData
	render() {
		return paint`
			<MindMapRoot .data=${this.data.root} />
			<MindMapFloats .data=${this.data.floats} />
		`
	}
}

class MindMapRoot extends PaintComponent {
	data: MindMapRootData
	render() {
		return paint`
			<MindMapLayout .name=${data.layoutName}>
				<lu:for ${this.data.children} />${item => paint`
					<MindMapMain .data=${item} />
				`}</>
			</>
		`
	}
}

class MindMapMain ...

class MindMapApp {
	data: MindMapData
	render() {
		return paint`
			<Camera2D>
				<MindMap .data=${data} />
			</>
			...
		`
	}
}
```


### 2. Flow Diagram:

```ts
class FlowDiagram extends PaintComponent {
	data: FlowDiagramData
	render() {
		return paint`
			<FlowDiagramNodes .data=${this.data.nodes} />
			<FlowDiagramConnections .data=${this.data.connections} />
		`
	}
}

class FlowDiagramApp {
	data: FlowDiagramData
	render() {
		return paint`
			<Camera2D>
				<FlowDiagram .data=${data} />
			</>
			...
		`
	}
}
```



## License

MIT
