# lupos.paint reference

[Quick start](README.md) · [Templates](#compiled-paint-templates) · [Scenes](#programmatic-scenes) · [Views and editing](#views-and-editing) · [Rendering and export](#rendering-and-export) · [Benchmarks](#benchmarks)

| Topic | Examples and API notes |
| --- | --- |
| Templates | [Bindings and events](#references-events-and-property-bags) · [Gestures](#touch-gestures) · [Conditions and loops](#conditions-and-repeated-children) · [Slots](#default-slot) · [Transitions](#transitions) · [Promises](#promise-content) · [Caching](#dynamic-constructors-and-branch-state) |
| Scenes | [Shapes](#shapes-and-paths) · [Curves](#curve-elements) · [Layouts](#layout-components) · [Geometry](#observing-geometry) · [Images and text](#images-and-text) · [Resources](#paint-resources) · [Lifecycle](#tree-and-component-lifetime) · [Frame order](#frame-order) |
| Editing | [Multiple renderers](#multiple-renderers) · [Controls](#view-controls) · [Document history](#document-edits-and-history) |
| Output | [SVG](#svg-rendering) · [Viewport](#viewport-and-culling) · [SVG export](#svg-export) · [Fonts](#canvas-snapshots-and-web-fonts) · [Canvas](#canvas-rendering) · [Custom renderers](#direct-rendering) · [Partial redraw](#partial-redraw-helpers) |

## Compiled paint templates

Import `paint` and the classes used as tags from `lupos.paint`. Compile the consuming project with a paint-aware version of `luc -e`. A plain TypeScript build leaves the tagged literal uncompiled and calling it throws an error.

```ts
import {Image, PaintComponent, type PaintRenderResult, Row, Text, paint} from 'lupos.paint'


/** A label that shares the remaining row width with an optional counter. */
class Profile extends PaintComponent {

	/** Inputs read by the render tracker. */
	name = 'Ada'
	avatar = '/avatar.png'
	count = 0

	/** Clear the avatar if the source fails. */
	onError() {
		this.avatar = ''
	}

	protected override render(): PaintRenderResult {
		return paint`
			<Row .gap=${8}>
				<Image .src=${this.avatar} .width=${32} .height=${32} @error=${this.onError} />
				<Text .layout=${{grow: 1}}>Hello ${this.name}!</Text>
				${this.count ? paint`<Text>Count: ${this.count}</Text>` : null}
			</Row>
		`
	}
}
```

Tags resolve to constructors in lexical scope, including aliases and local classes. Each constructor must accept zero arguments. Use `.property` for typed inputs and `@event` for events declared by the element. Template listeners use the rendering component as their receiver and stay registered on the element across scene changes.

Compiled templates own the structure of their static nodes. Change it through template expressions, control blocks and slots. Moving, reordering or removing individual static children by hand is unsupported. You can still move a whole mounted component or manage nodes you create yourself.

A repeated render at the same template site and with the same owner retains the original nodes. Group text creates an implicit `Text` graphic. An explicit `<Text>` body sets its `text` property. Interpolated strings are never parsed as markup. Dynamic content can include nested templates, existing paint nodes, scalars and arrays. Nullish and boolean content produces no children.

### References, events and property bags

```ts
return paint`
	<Rect
		:ref=${this.rect}
		:props=${this.style}
		.width=${80}
		@click.left.self.stop.once=${this.select}
		?:on=${this.enabled, this.eventName, this.handle}
	/>
`
```

Declare `rect: Rect | null = null` for an assignment or pass a callback accepting `Rect | null`. A reference receives its target on connection. Detaching an ancestor preserves the reference. Removing the template from its own slot clears it, and restoring a cached template publishes the same target again. Use `<Rect :resize=${size} :ref.binding=${this.resizeBinding} />` to capture the preceding binding instance. A conditional binding clears its reference when disabled.

Use `PaintProps<Rect>` for a bag of writable public inputs. Explicit properties and a `Text` body take precedence in either attribute order. Removing a key, passing a null or undefined bag, or disabling `?:props` leaves current values unchanged. To reset a property, supply its desired value explicitly. Observed bags track changes to their own keys.

Templates manage the lifecycle of their bindings. If you construct a binding yourself, call `afterConnectCallback` and `beforeDisconnectCallback` when its owner connects and disconnects, then `dispose()` when you discard it. Mounting or removing the element alone does not invoke these callbacks.

Detaching an element cancels active gestures. An explicit `fire()` can still invoke template listeners while detached and can consume a `once` listener. Discarding a template leaves its listeners on the element. Keeping a reference to an old element can therefore keep the original component alive, and remounting that element preserves its callbacks. Changing the event name in `:on` or disabling `?:on` releases the old registration even while detached.

Listeners added with `element.on()`, `once()` and `onMany()` stay registered across scene changes. An explicit `fire()` can reach them while detached. Register them once or pair registration in `onConnected()` with cleanup in `onWillDisconnect()`. Use `off()` or the disposer returned by `onMany()` to unsubscribe. Calling `removeAllListeners()` also removes template listeners on the element. Use `PaintGestureEvents.off()` to remove gestures registered with custom options.

All events accept `.once`. Only the first matching event consumes the binding. Remounting or replacing the callback keeps it consumed. Changing the event name, modifiers or options, or creating a new binding, gives it a fresh registration. Interaction events support `.self`, `.stop` and `.prevent`. Mouse and pointer events also accept button names such as `.left` and control keys such as `.Ctrl+`. Wheel events accept `.up` or `.down`.

Use `:on=${name, handler, options, modifiers}` for a dynamic event. Both trailing arguments are optional. For example, `:on=${'wheel', this.zoom, {once: true}, ['up']}` handles the first upward wheel event across all mounts of that binding. A conditional `?:on` evaluates the guard before any listener arguments.

### Touch gestures

With an interactive Canvas or SVG renderer, use the same gesture names as `lupos.html`. The first argument is a `PaintTouchEvent` with the initial hit target, current receiver, renderer, coordinates and original browser event.

```ts
return paint`
	<Rect @tap.once=${this.select}
		@slide:translate=${(event, moves) => this.preview(event.target, moves)}
		@slide=${(event, direction, start) => this.commit(direction, start)}
		?:on=${this.enabled, 'hold:start', this.openMenu, {becomeHoldAfterDuration: 350}}
	/>
`
```

Use `element.on('tap', handler, scope)` for default thresholds. Use `PaintGestureEvents.on(element, name, handler, scope, options)` for custom thresholds and the matching `PaintGestureEvents.off` to remove the registration. Each renderer tracks its own contacts. Gesture handlers support `.once`, `.self`, `.prevent` and `.stop`.

The shared recognizers cover `tap`, `double-tap`, `hold:start`, `hold:end`, `slide`, `slide:translate` and the `:start`, `:transform` and `:end` phases of `pinch-zoom` and `pinch-transform`. Distances, slide deltas, start points and pinch matrices use client coordinates. Set `touch-action` on the host when the browser's default panning or zooming would interrupt a gesture.

### Conditions and repeated children

```ts
return paint`
	<Row>
		<lu:if ${this.loading}>
			<Text>Loading</Text>
		</lu:if>
		<lu:elseif ${this.items.length}>
			<lu:for ${item, index} of ${this.items} key="id">
				<Text .layout=${{grow: 1}}>${index + 1}. ${item.name}</Text>
			</lu:for>
		</lu:elseif>
		<lu:else>
			<Text>Empty</Text>
		</lu:else>
	</Row>
`
```

Only the selected branch evaluates its content. Add `cache` to the opening `<lu:if ${condition} cache>` to keep detached alternatives and their local state. By default, switching branches releases the old content.

Use `key="id"` or `key=${item => item.id}` to retain rows across reordering and replacement. Explicit keys must be unique within a list. Without a key, each item supplies its own identity and equal items match in occurrence order. Ordinary arrays interpolated outside a loop continue to match by position.

The callback form accepts a function of the item and index. Each loop tracks its collection and row reads through the Lupos update queue. Compile with `luc` for loop variable scope, type inference and reactive updates.

```ts
return paint`
	<lu:for ${this.items} key=${item => item.id}>
		${(item, index) => paint`<Text>${index + 1}. ${item.name}</Text>`}
	</lu:for>
`
```

### Default slot

Layouts receive their children directly. A component that renders its own wrapper can place caller-supplied children with a default `<slot />`. The caller owns the expressions and event handlers. The receiver chooses where the children appear and supplies optional fallback content.

```ts
import {PaintComponent, type PaintRenderResult, Row, Text, paint} from 'lupos.paint'


/** Wrap the caller's children in a row. */
class Panel extends PaintComponent {

	protected override render(): PaintRenderResult {
		return paint`<Row><slot><Text>No selection</Text></slot></Row>`
	}
}
```

Supply content with `<Panel><Text>${this.name}</Text></Panel>`. A self-closing `<Panel />` evaluates the fallback. Branches, lists and slots add no layout wrappers.

### Named slots

A rendering component can select caller content by static name. Supply `slot="name"` on a direct child element. Put `<slot name="name" />` in the receiver's template. Unmarked children go to the default outlet.

```ts
import {Column, PaintComponent, type PaintRenderResult, Rect, Text, paint} from 'lupos.paint'


/** Places a title above the default slot. */
class Card extends PaintComponent {

	protected override render(): PaintRenderResult {
		return paint`
			<Column>
				<slot name="title"><Text>Untitled</Text></slot>
				<slot />
			</Column>
		`
	}
}

let card = paint`
	<Card>
		<Text slot="title">Sales</Text>
		<Rect .width=${120} .height=${20} />
	</Card>
`
```

Children with the same name retain their source order. Each outlet evaluates its fallback only if that name is absent. Use one active outlet per name. The caller owns the nodes, including their original event context, when a wrapper or dynamic receiver changes.

### Transitions

The built-in `:transition` binding plays on direct insertion. Roots in the same template leave together after all their effects finish. Separate templates can leave independently. Import the effect factories used in the template from `lupos.paint`.

```ts
import {fade, fly, paint, PaintComponent, type PaintRenderResult, Rect, scale} from 'lupos.paint'

class Panel extends PaintComponent {
    /** Reuse the same rectangle when the panel reopens. */
    open = true

    protected override render(): PaintRenderResult {
        return paint`
            <lu:if ${this.open} cache>
                <Rect .width=${120} .height=${60}
                    :transition.enter=${[fade({duration: 150}), scale({from: 0.8})]}
                    :transition.leave=${fly({y: 20, duration: 150})}
                />
            </lu:if>
        `
    }
}
```

- Use `:transition=${fade()}` to play in both directions. A compatible effect reverses from its current progress when the same instance returns during leave.
- Use `.global` for changes to ancestors, or `.local` for the default direct behavior. A function such as `${() => fade({duration: this.duration})}` reads the options at playback time. Passing `null` cancels the effect.
- The built-ins are `fade`, `scale`, `fly`, `rotate`, `pathMove`, `pathGrow` and `frameRange`. Use `pathGrow` on a `Path` or a generated curve. Rotation uses radians. A custom `perFrame` callback can return an opacity multiplier, a local transform, parent-space offsets or a reveal fraction.
- Listen for `@transition-enter-started`, `@transition-enter-ended`, `@transition-leave-started` and `@transition-leave-ended`. An interrupted phase skips its end event.

Effects preserve authored properties and intrinsic measurements. Leaving nodes keep their layout space until they detach. Reordering existing keyed rows preserves their connections.

Template parts start and reverse bound transitions. To close the panel above, set `panel.open = false` in a compiled method and use `await scene.transitions.untilEnd()` to wait for removal and presentation. Returning the same branch during leave restores input and cancels its pending removal.

For imperative playback on a mounted element, use `new Transition(element).enter(fade())` or `leave(fade())`. Both leave the element mounted. Moving an element within its scene preserves playback. Calling `element.remove()`, `scene.unmount(element)` or `scene.dispose()` detaches immediately and cancels effects on the detached subtree.

The scene shares one clock across renderers. Set `scene.transitions.manual = true` before mounting for deterministic playback. Await `scene.untilRendered()` to prepare the first frame, then call `scene.transitions.advance(deltaMs)` and await `scene.untilRendered()` after each step. Use `scene.transitions.finish()` to seek to the end and `await scene.transitions.untilEnd()` to wait for playback, removal and presentation.

### Custom bindings

A binding is a class in lexical scope. Its constructor receives the target paint element and the template's receiver. Either trailing argument may be omitted. Use `update` to receive values. Implement `Part` with `afterConnectCallback` and `beforeDisconnectCallback` for connection changes, and `Disposable` with `dispose` for permanent cleanup.

```ts
import type {Binding} from 'lupos'
import {type PaintRenderResult, Rect, paint} from 'lupos.paint'

class resize implements Binding<[number]> {

	/** Rectangle controlled by this instance. */
	private target: Rect

	constructor(target: Rect) {
		this.target = target
	}

	/** Apply the latest width. */
	update(width: number) {
		this.target.width = width
	}
}

function bars(width: number, enabled: boolean): PaintRenderResult {
	return paint`
		<Rect :resize=${width} />
		<Rect ?:resize=${enabled, width} />
	`
}
```

Use comma-separated arguments for a binding that takes several parameters. With `?:name`, the first expression is the guard. Remaining expressions run only when enabled. Inputs are applied before connection.

As in `lupos.html`, disabling a conditional binding clears its reference. If the binding implements `dispose()`, disabling calls it directly without a separate `beforeDisconnectCallback()`. Release all resources in `dispose()`. Enabling the binding again creates a new instance.

Bindings without `dispose()` disconnect if connected and reuse the same instance when enabled again. Caching a subtree keeps active bindings of either kind and reconnects them when the subtree returns.

### Promise content

Interpolate a promise directly, or provide pending content with `lu:await`.

```ts
import {paint, type PaintRenderResult, Row, Text} from 'lupos.paint'


/** Displays a placeholder while the label loads. */
function label(result: Promise<string>): PaintRenderResult {
	return paint`
		<Row>
			<lu:await ${result}><Text>Loading…</Text></lu:await>
		</Row>
	`
}
```

The resolved value can be any synchronous paint content, including a template or a list. An immediate resolution skips the fallback. Without a fallback, the slot keeps its previous content until the replacement resolves. New slots start empty. Replacement and disconnection prevent stale writes. A retained range can apply a settled result on reconnection. An active rejection clears pending content and reports an update error through the scene.

`scene.untilRendered()` waits for queued work so pending content can be displayed. To include outstanding requests, start the render inside `UpdateQueue.runUntilSettled` from `lupos`.

### Content updates

The compiler emits direct text runs for definite strings and numbers. Nullable text, individual nodes, single templates and homogeneous node or template lists can use `SlotContentType` hints from `lupos`. Nullish values remove the range without losing its category. Mixed arrays keep recursive positional reconciliation. Mutating an observed list in place still updates membership. Static primitive inputs can move into initialization. Changing unrelated inputs skips unchanged scalar and node slots.

A slot's `connected` flag controls whether it can activate content. A disconnected slot retains its content and resumes pending results when it reconnects. `hasContent()` returns `false` for an empty list. `clear()` cancels the current request and removes the content while preserving the slot's connection.

For a manually managed template, `leave()` starts disconnection so the owner can reconcile the range. Use `await template.recycleNodes()` to disconnect and remove the roots for reuse. Synchronous removal completes immediately. A projection range exposes `firstNode`, `lastNode`, `walkNodes()` and `moveTo(parent, before?)`.

### Dynamic constructors and branch state

Use a constructor expression as the tag and `</>` as its closing tag. The constructor must create a paint element with no arguments. Properties and events are checked against the element type.

```ts
import {PaintComponent, type PaintRenderResult, Row, Stack, Text, paint} from 'lupos.paint'


/** The caller's label follows its current layout. */
class Preview extends PaintComponent {

	/** Changing this input replaces only the layout instance. */
	container: typeof Row | typeof Stack = Row

	/** Changing the label keeps the existing layout and text. */
	label = 'Preview'

	protected override render(): PaintRenderResult {
		return paint`
			<${this.container}>
				<Text>${this.label}</Text>
			</>
		`
	}
}
```

A constructor change releases the old bindings. The caller's children retain their identities and move into the new group or its default slot.

Use `lu:keyed` to reset state when an identity changes. Add `cache` to restore each key's previous instance. A switch evaluates its selector once, compares cases in order with strict equality and renders only the first match. An optional `lu:default` comes last.

```ts
return paint`
	<lu:keyed ${this.documentId}>
		<lu:switch ${this.mode} cache>
			<lu:case ${'edit'}><Editor /></lu:case>
			<lu:case ${'preview'}><Preview /></lu:case>
			<lu:default><Text>Choose a view</Text></lu:default>
		</lu:switch>
	</lu:keyed>
`
```

Here each mode retains its state until the document changes. For an expression returning a template or a nullish value, `<lu:cache>${this.renderPanel()}</lu:cache>` caches by template site. Caches retain disconnected instances until their owning template is released. Use uncached keyed blocks for unbounded identities.

### Compiler and editor

Build the matching `lupos` CLI and web runtime before building `lupos.paint`. The CLI compiles paint templates and checks lexical loop variables. The runtime provides the list reconciliation helpers. For editor integrations, `lupos/mirror-provider` exports `buildTypeScriptMirror`, source position mappings and `getPaintTemplateDiagnostics`. The mirror supports TypeScript completion, hover, definitions, references and rename on paint properties and constructors.

## Programmatic scenes

Compile the application with `luc -e` so Lupos tracks reads inside `render()`. Change observed inputs inside a component method or a compiled callback. Lupos skips automatic tracking for assignments at module scope. When writing there, call `component.willUpdate()` after changing the inputs.
Lupos schedules work with `requestAnimationFrame`. For Node tests, see the [frame clock in the test setup](tests/core/setup.ts).

```ts
import {MemoryRenderer, PaintComponent, type PaintRenderResult, PaintScene, Rect} from 'lupos.paint'


/** A bar that retains the same rectangle between renders. */
class Bar extends PaintComponent {

	/** Current length in scene units. */
	length = 10

	/** A primitive owned by this component. */
	readonly rect = new Rect(0, 8, 'teal')

	/** Apply the input before the child is first connected. */
	override render(): PaintRenderResult {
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
bar.willUpdate()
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
- `element.setTranslation(x, y)` replaces the translation in parent coordinates and preserves scale, skew and rotation. The element owns a fresh transform snapshot whenever the position changes.
- Geometry determines layout. `paintedBox` includes a basic half-stroke expansion for ordinary shapes. Sharp miters and projecting caps can extend beyond it.
- `getPath()` caches geometry. After editing a source curve in place, call `path.invalidateGeometry()`. Replace reshape options and dash arrays to update them.
- `Path` accepts a `CurvePath` or `CurvePathGroup`. `reshapedPath` applies partial extraction and smoothing. `renderPath` also applies variable-width stroking. A renderer can call `getRenderPath(viewScaling)` for its own scale. Paint a tapered outline with the stroke paint as a fill.

Use `curve.reshape(options, viewScaling, style)` to reshape a single `CurvePath` directly. The scale defaults to `1` and the stroke style is optional. The returned `continuous` path includes trimming and smoothing. The `result` is that centerline or its variable-width outline. A dashed outline is a `CurvePathGroup`, even when the dash pattern leaves no visible segments.

The relative drawing methods on `CurvePath` and `CurvePathGroup` use the current endpoint as their origin, including Bézier control points. To interpolate two drawable paths, create `let mix = from.makeMixer(to)` once and call `mix(rate)` for each frame. Both paths must be open or both closed. Unequal cubic segment counts are aligned by distance along each path.

Path coordinate queries return the parameter `t` used by `pointAt(t)`. Use `mapT2U(t)` for the fraction of total path length.

### Curve elements

`Line`, `Polyline`, `Polygon`, `Arc`, `EllipticalArc`, `QuadraticBezier` and `CubicBezier` extend `Path`. Each exposes its generated `path` for reading. Set geometry properties to change it. All seven support empty constructors and share the reshape and stroke settings above.

Use `segment.setEndpoints(x1, y1, x2, y2)` on a line, arc or Bézier to update both endpoints in one geometry change. Control points and arc options are preserved. Individual property setters remain available for templates.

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

- `Stack.align` defaults to `Direction.TopLeft`. Ordinary children share one `alignedAnchor` in stack coordinates. The stack measures the union of their bounds around their anchors, including margins, then aligns the union inside the padded content box. A child can supply a direction or a local `{x, y}` point through `layout.anchor`.
- Children with `layout.position` stay outside the anchor group and contribute no automatic size. Each axis uses its own insets, falling back to `Stack.align` when neither edge is set. All children retain their drawing order.
- `Contain` normalizes the union of transformed children into the padded box while preserving relative positions.

#### Measurement and reflow

- `intrinsicSizes` reports natural limits. Text uses the widest grapheme and the longest explicit line, including rich text font overrides. An automatic text height depends on the resolved width.
- `measureFor({maxWidth: 120})` offers up to 120 units. `measureFor(LayoutConstraints.exact(120, null))` requests 120 units and an automatic height. These queries leave displayed lines and placement untouched.
- `measuredBox` is the natural box. `layoutBox` is the resolved local footprint. `localBox` includes visual overflow. Fixed graphics retain their authored geometry within their slots. Rotated and skewed children use fixed transformed footprints.
- Rows allocate widths before wrapping text. Columns resolve child widths before collecting heights. A definite row height may establish an image's preferred width. When the row height comes from the text, stretching keeps the chosen image width. Use `fit` to control how the pixels occupy that box.
- A component can override the protected `layoutRoot` getter to delegate sizing to one direct child. Other children contribute to visual bounds. Custom layouts implement `measureContent()` and `arrangeContent()`. Use `invalidateArrangement()` for placement-only changes.

#### Observing geometry

Read geometry in `render()`, a Lupos computed getter or a watcher. The scene publishes changed outputs after arranging children and composing world transforms. If a component changes the tree in response, every renderer waits for the resulting layout to settle. Use `await scene.untilRendered()` to read the result outside a tracked computation.

```ts
import {Line, paint, PaintComponent, type PaintRenderResult, PaintElement} from 'lupos.paint'


/** Connect two elements even when they have different parents. */
class Connector extends PaintComponent {

	/** Both inputs are ordinary component properties. */
	from: PaintElement | null = null
	to: PaintElement | null = null

	protected override render(): PaintRenderResult {
		if (!this.from?.worldVisible || !this.to?.worldVisible) {
			return null
		}

		let a = this.from.getBoxRelativeTo(this)
		let b = this.to.getBoxRelativeTo(this)
		if (!a || !b) {
			return null
		}

		return paint`
			<Line
				.x1=${a.x + a.width} .y1=${a.y + a.height / 2}
				.x2=${b.x} .y2=${b.y + b.height / 2}
			/>
		`
	}
}
```

Pass the two retained elements as `.from` and `.to`. A relative box can be `null` before the first measurement, across scenes or when the destination transform cannot be inverted. Replacing an endpoint or removing the connector releases its old subscriptions.

- Read `layoutBox` for the allocated frame, `contentBox` for the padded area of a layout and `localBox` for the full extent including overflow. Ordinary elements share their local box with their layout footprint. A component with a layout root delegates its footprint to that root.
- Use `worldBox` or `getBoxRelativeTo()` to follow motion. Use `targetWorldBox`, `targetWorldTransform` or `getTargetBoxRelativeTo()` to ignore temporary transition transforms. Both include layout placement and authored transforms.
- A path edited in place needs `invalidateGeometry()`. Logical path consumers update even when the bounding box stays equal. Speculative measurement and renderer sampling are independent of published layout.
- Keep a connector outside the subtree whose bounds it reads. A component that repeatedly increases its own measured size causes the frame to fail with a diagnostic naming the last changed output.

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

let note = new RichText('Status <b style="color:teal">ready</b>')

scene.root.append(photo, title, note)
await photo.untilLoaded()
await scene.untilRendered()
scene.dispose()
```

- `Image` shares a decoded source by URL and loader while in use. Pass a custom loader as the fourth constructor argument. Set either dimension to `null` for automatic sizing. Read `placement.source` and `placement.destination` after loading to apply `fill`, `contain` or `cover`.
- `untilLoaded()` resolves to false for a failed, replaced or detached request. `scene.untilRendered()` waits for current layout and presentation. It does not wait for external downloads.
- Text uses browser canvas metrics when available. Other hosts use an approximate advance by default. Set `measurer` to supply host font metrics and call `invalidateText()` when a font becomes available.
- Read `lines` after layout. Each line has an alphabetic baseline `y` and positioned runs. Use `run.color ?? text.color` for each run. Width, height and `maxLines` control wrapping and ellipsis. Layouts use the internal `child.$setLayoutSize(width, height)` method during arrangement to preserve authored sizes.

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
- Elements mix in tree operations, so `instanceof PaintNode` misses elements. Use `isGraphic()`, `isShape()`, `isPath()` and `isTextBlock()` for TypeScript narrowing.
- A line matches both `element.elementType === PaintElementType.Line` and `element.elementFlags & PaintElementFlags.Path`. Subclasses inherit the nearest built-in type and its categories. Resources expose `resourceType` and `resourceFlags`.
- Use `childNodes`, `firstChild`, `lastChild`, `previousSibling` and `nextSibling` for structural positions. Layout uses `children`, which skips comments.
- Groups support `append`, `prepend`, `appendChild`, `insertBefore`, `removeChild` and `replaceChildren(array)`. A node can call `before`, `after`, `replaceWith` or `remove`. Moving within a scene preserves identity and connection.
- Editing only comments leaves layout and renderers idle.
- Return a template, node, string, number or ordered array from `render()`. Return `null` to clear children or `undefined` to manage them manually.
- `onCreated` runs once. `onConnected` and `onWillDisconnect` run per connection. Both `onWillDisconnect` and `will-disconnect` see `connected === false` before child parts disconnect.
- After child reconciliation, the component calls `onUpdated`, fires `updated` and calls `onReady` on the first completed update. If a callback disconnects the component, the remaining steps stop. Call the superclass hook when overriding lifecycle methods with inherited observers.
- Wait for component content with `untilUpdated()`. Use `untilConnected()` or `untilWillDisconnect()` for the next connection or disconnection. The callback equivalents are `whenUpdated`, `whenConnected` and `whenWillDisconnect`. Wait for geometry and renderer output with `scene.untilRendered()`.
- Lupos manages fields initialized directly with `new` for classes implementing `Connectable`. Assign nested paint components in the constructor or create them in a factory so the scene owns their lifecycle. Primitive fields such as `new Rect()` can be initialized directly.
- `node.attached` reports scene membership. A `PaintComponent` is both a group and a part. Its `connected` property controls reactive work. While a leave effect plays, it can be attached and disconnected at the same time.
- Use `scene.mount(component)` to attach and connect a root component. For a manually inserted child, call `scene.connectComponent(child)` after attaching it. Moving within the scene preserves the connection. Leaving the scene disconnects it. Compiled children connect and disconnect in template order. Change template-owned content through its owner.
- Loops and promises have plain comment markers. If you create a block manually, place its `marker` and manage its part callbacks explicitly. Moving the marker alone never starts or stops tracking.
- Direct event registrations survive disconnection. Release external subscriptions in `onWillDisconnect`.
- In plain JavaScript, call `component.willUpdate()` after changing inputs. The built-in setters for rectangle size, fill, opacity and transform schedule work directly.

### Tree reads in components

Reading `parent`, `scene`, `attached`, child lists, siblings, ancestry or tree order does not subscribe a component to changes. If a render depends on a child count or ordering, use the reactive data that drives the list or call `component.willUpdate()` after editing it.

Geometry reads remain reactive. Relative transforms track scene membership and follow parent links in detached trees.

### Frame order

1. Components enqueue directly on the Lupos `UpdateQueue`. It coalesces repeated requests and processes pending components by creation ID (`iid`). Tree moves do not change this order.
2. After Lupos updates settle, dirty elements measure from the leaves up. Containers pass constraints down, receive resolved sizes back and commit allocations and offsets in parent-first order.
3. The scene updates affected bounds, world transforms and opacity. Replace `node.transform` to change its local matrix.
4. The attached renderers read the settled scene synchronously in attachment order. `scene.untilRendered()` waits for all passes and rejects on failure or unbounded feedback.

## Views and editing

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

#### Deferring a minimap during transitions

Attach a secondary renderer with `deferDuringTransitions` to keep its last frame while the main view animates.

```ts
let main = new SVGRenderer()
let minimap = new SVGRenderer()
let scene = new PaintScene(main)
scene.addRenderer(minimap, {deferDuringTransitions: true})
```

Ordinary updates still draw immediately when the scene is idle. While transitions are preparing, delayed, playing or waiting for removals, the minimap holds all changes, including viewport requests. Once the last transition and removal settle, it draws the accumulated changes in one pass. Attaching during playback defers even the first draw. Continuous playback can therefore keep the minimap waiting indefinitely.

Use `await scene.untilRendered()` for the current pass and `await scene.transitions.untilEnd()` for the settled frame. The option defaults to `false` and lasts until the renderer is removed.

### View controls

Attach one `PaintView` to each editable Canvas or SVG renderer. The view manages keyboard focus, pointer gestures and camera navigation. A second renderer attached to the same scene can use a different camera.

```ts
import {CanvasRenderer, PaintScene, PaintView, Rect} from 'lupos.paint'


let renderer = new CanvasRenderer(undefined, {width: 640, height: 360})
renderer.appendTo(document.body)

let scene = new PaintScene(renderer)
let view = new PaintView(renderer, {
	viewer: {padding: 16, wheelTo: 'zoom', panButton: 'middle'},
})

scene.mount(new Rect(120, 60))
await scene.untilRendered()
view.viewer.fitContent()
```

- Set `view.enabled = false` to suspend controls. Call `view.dispose()` to release them and restore the renderer's original interaction setting. The caller still owns the scene and host element.
- Use `renderer.fitContent = true` for continuous fitting or `renderer.fitToContent()` for a single fit after layout. Assigning `renderer.viewport.transform` cancels both, even if the matrix is unchanged.
- Use `view.overlay.mount(component, 'scene')` for components that follow the artwork or `'view'` for fixed-size controls. Removing a mounted component disconnects it.
- Use `view.overlay.createLayer('scene')` or `view.overlay.createLayer('view')` for passive decoration groups. Set `group.disabled = false` to enable interaction. Drag previews default to scene coordinates for both placement and movement.
- Place the renderer in a positioned container. `PaintView` manages overlay mounting and removal. Decorations stay out of content bounds and exports.
- Use `new PaintOverlay(renderer)` after mounting the renderer for a standalone overlay. Call `dispose()` when finished.
- Use `PaintView.of(renderer)` to resolve a view from its main or overlay renderer. Drag, selection and resize controllers use the same interaction owner.

### Dragging and picking a destination

Use `new ViewDragger(element)` to follow a press through movement and release. Use `new PointerTracker(view)` when the user activates a tool, moves freely and clicks a destination.

| Tool | Start | During movement | Finish |
| --- | --- | --- | --- |
| `ViewDragger` | Move at least 3 client pixels by default, or hold on touch with `holdToStart` | Read `sceneOffset` to move artwork or `viewOffset` to pan | Release the pointer. Call `getHitTarget()` on the event to find the drop target |
| `PointerTracker` | Call `start()` | Read `scenePoint` and `target` to preview a destination | Press the primary button inside the view, or call `finish()` |

Both tools report movement through `moved`. After `started`, a session emits `finished` or `cancelled`, then `ended`. Use `ended` to clear previews and `dispose()` to release the tool. A dragger's `will-start` listener can call `event.preventDefault()` to let another eligible gesture take over.

### Document edits and history

Use `DataModifier` to index an editable document by stable IDs. Define which properties contain child collections. Edit those collections through tree operations so a move preserves the original objects and updates the index.

```ts
import {DataHistory, DataModifier} from 'lupos.paint'


/** A document node with optional descendants. */
interface Item {
	id: string
	name: string
	children?: Item[]
}


let store = new DataModifier<Item, 'node', string>({
	idOf: item => item.id,
	rootType: 'node',
	childKeys: {node: 'children'},
})
store.setRoot({id: 'root', name: 'Map'})
let history = new DataHistory(store)

store.transaction(() => {
	store.insertChild('root', 'node', {id: 'a', name: 'A'})
	store.set('a', ['name'], 'First stop')
}, {label: 'Add stop'})

history.undo()
history.redo()
history.dispose()
```

An outer transaction publishes one change. An exception restores the original objects so existing observed views and subscriptions remain valid. Use `store.beginTransaction()` for a session spanning multiple input events, then call `commit()` or `rollback()`. Apply incoming patches with `store.apply(patch, {origin: 'remote'})` so history can protect remote changes during local undo and redo. A remote insertion starts a new identity for each ID in its subtree. History skips conflicting restorations and dependent edits.

## Rendering and export

### SVG rendering

```ts
import {Box, Matrix} from 'ff-kit'
import {PaintScene, Rect, Row, SVGRenderer, Text} from 'lupos.paint'

let renderer = new SVGRenderer()
renderer.el.setAttribute('viewBox', '0 0 640 360')
document.body.append(renderer.el)

let scene = new PaintScene(renderer)
let row = new Row()
let bar = new Rect(120, 24, 'steelblue')
row.gap = 12
row.append(new Text('Count'), bar)
scene.mount(row)
await scene.untilRendered()

let native = renderer.getElement(bar)
bar.width = 180
renderer.viewport.transform = Matrix.i().scale(1.5).translate(12, 16)
await scene.untilRendered()
console.log(native === renderer.getElement(bar)) // true

let svg = await renderer.exportSVG({padding: 12, background: 'white'})
let file = await renderer.exportBlob({bounds: new Box(0, 0, 320, 180)})
```

Pass an existing SVG to `new SVGRenderer(svg)` to keep its attributes and unrelated children. Each renderer owns one `<defs>` and one viewport group. Attach a separate instance per view. Detaching a renderer releases its nodes and definitions and makes it available to another scene.

Groups retain their native hierarchy, local placement, opacity and visibility. Comments produce no DOM. Reordering a keyed list moves native elements. Gradients, clip paths, masks and patterns share definitions within a target. Text uses the measured runs and alphabetic baselines from layout. Images display their placeholder until decoding succeeds.

#### Shared view options

`SVGRenderer` extends `PaintViewRenderer`. Each renderer owns its host, viewport, background and fitting settings. `ViewDirty` coalesces view changes independently of the scene's element flags.

```ts
let minimap = new SVGRenderer(undefined, {
    width: 240,
    height: 150,
    background: '#fff',
    fitContent: true,
    padding: 8,
    simplifyDetails: true,
})

minimap.appendTo(container)
scene.addRenderer(minimap, {deferDuringTransitions: true})
```

- `resize(width, height)` manages dimensions in logical units. The native size changes on presentation. Without managed dimensions the SVG host keeps its own attributes.
- `syncContainerSize: true` follows the parent while attached to a scene. Use `appendTo(container)` to move the host and `remove()` to stop observing and remove it from the DOM. Use `scene.removeRenderer(renderer)` to stop scene updates.
- `fitContent: true` centers the full painted scene, including offscreen content. `padding` accepts one number or one to four values in CSS order. Assigning a manual transform ends automatic fitting. Call `fitToContent()` for a single fit after pending layout, then await `scene.untilRendered()`.
- `simplifyDetails: true` displays text and images as colored blocks. Layout, other views and full-detail snapshots are unchanged.

#### Viewport and culling

- Assign `renderer.viewport.transform` to pan or zoom. `sceneToView(point)` and `viewToScene(point)` convert coordinates. A singular transform disables culling and makes point inversion unavailable.
- Set `renderer.viewport.bounds = new Box(0, 0, 640, 360)` to cull graphics outside that rectangle in SVG user units. Explicit bounds survive resizing. Assign `undefined` to follow managed dimensions, or `null` to remove the limits. Setting `renderer.culling = false` skips visibility rejection while preserving the bounds for fitting and export. The host determines actual clipping.
- `getElement(node)` returns `null` for culled or removed elements. A returning leaf gets a fresh native handle. Small pans that stay within the current visibility margin skip scene traversal.
- View changes coalesce through `scene.invalidateRenderer(renderer)`. The target can receive an empty dirty map. Other renderers, component updates and layout remain idle for a view-only change.

#### SVG export

`exportSVG()`, `exportString()` and `exportBlob()` wait for the scene and capture a detached snapshot with fresh definition IDs. A full export includes offscreen graphics. The live host and its unrelated DOM are excluded.

- Supply scene-space `bounds` for a precise crop. Automatic bounds use transformed painted boxes and can include extra space around joins, rotations and clips. Use `padding` for additional clearance, including text overhang.
- `useViewport: true` applies the current transform and uses the viewport bounds when available. Explicit bounds take priority. Padding and the optional background apply in output coordinates.
- `embedImages: true` embeds decoded image URLs once per source. External URLs must be readable by the browser. Await `image.untilLoaded()` before export when image decoding is still in progress.

- Export a branch with `root` to retain its ancestors' placement, opacity, clips and masks while excluding siblings. A crop with `bounds` alone includes overlapping siblings.
- `width` and `height` include padding. Supply one to keep the aspect ratio, or both to center the artwork inside the requested dimensions. With neither dimension, `scale` multiplies the natural size before padding. Omit `background` to inherit the renderer backdrop or set it to `null` for transparency.

#### Canvas snapshots and web fonts

```ts
let canvas = await renderer.exportCanvas({
    root: row,
    width: 400,
    height: 150,
    padding: [8, 12],
    pixelRatio: 2,
})

let png = canvas.toDataURL('image/png')
```

`SVGRenderer.exportCanvas()` decodes a detached, self-contained SVG into an HTML canvas. The example produces an 800 × 300 bitmap. The default pixel ratio is 1. The live SVG stays in place.

Canvas snapshots automatically embed images and referenced web fonts from readable stylesheets. For standalone SVG output, request `embedFonts: true` and `embedImages: true`. Font URLs must be readable by the browser. For programmatic fonts or stylesheets whose rules cannot be read, pass `fontCSS` with the relevant `@font-face` declarations and accessible URLs or data URLs. System fonts use the browser's installed faces.

Load custom fonts before measuring text to ensure correct advances and line breaks. For example, await `document.fonts.load('16px "My Font"', 'Sample')` before mounting the text. Embedding preserves the positions already measured by the scene. Await `scene.transitions.untilEnd()` before export when the final transition state is required.

### Canvas rendering

`CanvasRenderer` draws the live tree to a Canvas 2D bitmap. It can share a scene with SVG, other Canvas targets and in-memory renderers. Each target owns its viewport, damage history, native paths, paint resources and compositing surfaces.

```ts
import {CanvasRenderer, PaintScene, Rect, SVGRenderer} from 'lupos.paint'

let main = new CanvasRenderer(canvas, {width: 1200, height: 800})
let minimap = new CanvasRenderer(undefined, {
    width: 240,
    height: 150,
    fitContent: true,
    padding: 8,
    simplifyDetails: true,
})

minimap.appendTo(container)

let scene = new PaintScene(main, new SVGRenderer(svg))
scene.addRenderer(minimap, {deferDuringTransitions: true})
scene.mount(new Rect(100, 50, 'royalblue'))
await scene.untilRendered()

let preview = await main.exportCanvas({width: 400, padding: 12})
let file = await main.exportBlob({type: 'image/webp', quality: 0.9, pixelRatio: 2})
```

- Pass an existing canvas or use `renderer.el` to access the created host. The renderer owns its 2D context, CSS dimensions and bitmap. Provide the logical size explicitly or enable `syncContainerSize` to follow its parent.
- `renderer.resize(width, height, pixelRatio?)` batches changes until presentation. The live pixel ratio defaults to the host device scale. Viewport coordinates and layout stay in logical units, including when the bitmap has twice the resolution.
- `partialRendering` defaults to true. A local change repaints previous and current extents with overlapping siblings in tree order. The renderer expands the area around crossing curves to keep antialiasing consistent. Large or cascading changes, viewport changes and failure recovery use a complete redraw.
- Canvas uses the same measured text runs, image sources, shaped paths and resources as SVG. Load web fonts before measuring text. Wait for `image.untilLoaded()` to include a decoded image. Export and luminance masking require readable image pixels. Cross-origin sources need an image loader and server configured for CORS.
- Opacity and masks composite complete subtrees before blending. Nested layers reuse a bounded scratch pool. `scene.removeRenderer(renderer)` clears the bitmap and releases caches. `renderer.remove()` only removes the host from the DOM.
- `exportCanvas()` draws a full-detail detached bitmap from the live tree. `exportBlob()` supports PNG (default), JPEG and WebP where available. Both accept the same crop, subtree, view, padding and output sizing as SVG. Export resolution defaults to one pixel per output unit. A deferred minimap continues to show its old frame while an export captures the current scene. Wait for `scene.transitions.untilEnd()` for a settled export.

### Direct rendering

Implement `PaintRenderer.render(scene)` and `clear()`. The optional `attach(scene)` hook runs before the first draw. A renderer reads live nodes, including custom subclasses, directly from the scene.

- `scene.walkElements()` yields the root, components, groups and graphics in preorder on demand. Use it for a full draw. `scene.walkNodes()` includes comment anchors for tree inspection. A `Rect` is a `PaintGraphic` leaf with `width`, `height`, `fill`, `worldTransform` and `worldOpacity`.
- `scene.dirtyNodes` maps affected elements to combined `PaintDirty` flags. Inside `render`, `node.dirty` gives the same flags for a mounted node. To draw a subset in tree order, use `[...scene.dirtyNodes.keys()].sort(PaintNode.compareTreeOrder)`.
- `scene.removedNodes` contains disconnected elements and their element descendants. Release resources by identity. A node may already belong to another scene.
- Each renderer receives `PaintDirty.All` for every mounted element on its first draw. Existing renderers continue to receive incremental changes.

| Change | Flags and work |
| --- | --- |
| Fill, stroke, color or resource revision | `Style` on the affected consumers |
| Width or height | `Geometry` on the graphic and `Layout` on affected ancestors. Fixed frames stop natural size propagation |
| Local transform | `Transform` throughout the subtree and `Layout` on affected ancestors. Local measurement stays cached. Flex and Stack apply translation after placement |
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


### Partial redraw helpers

A renderer that repaints pixels can own a `PaintDamage` instance. Call `damage.update(scene)` during each presentation, starting with the first full draw, and `damage.clear()` on detach. The result is the scene-space union of the previous and current affected bounds, or `null` for no damage. Include overlapping unchanged graphics when repainting that area. View transformations also require handling the changed view separately.

`getGraphicBounds(graphic, view)` and `getPaintedBounds(root, view)` include strokes and scale-dependent outlines. `ViewportCuller` tracks the distance to the next possible visibility change. SVG uses native element updates directly.

## Benchmarks

Run the benchmarks from the package root with Chromium available. Set `CHROME_PATH` for a custom browser location.

| Command | Workload |
| --- | --- |
| `npm run benchmark:geometry` | Connector updates through settled presentation, with separate measurement and bounds counters |
| `npm run benchmark:canvas` | Draw time, fills, paths and gradients for grids of 1,000 and 10,000 elements |
| `npm run benchmark:compare` | Two copies of the same build to estimate timing variation |

To compare changes, build the reference version and copy the following directories into a separate snapshot folder.

| Source | Snapshot subdirectory |
| --- | --- |
| `out` | `paint` |
| `node_modules/lupos/web/out` | `lupos` |
| `node_modules/ff-kit/out` | `ff` (optional) |

After editing, run `npm run benchmark:compare -- <snapshot-folder>`. The server loads both builds before Chromium starts.
Avoid concurrent builds and tests. Compare small differences with the identical-build control.

| Flag | Effect |
| --- | --- |
| `--quick` | Shorten the comparison |
| `--production` | Disable Lupos diagnostics in memory for both builds. Also supported by `benchmark:geometry` |
| `--views` | Include overlapping and distributed Canvas and SVG scenes |
| `--extended` | Include views, endpoint motion, transforms, cubic curves and different write orders |
| `--profile` | Sample allocations and time individual update passes after the main comparison |

The comparison alternates which build runs first across six pairs of batches. It reports median and P95 elapsed time, median thread CPU time per update and a paired percentage. Negative percentages mean the candidate took less time. Counters are collected separately.
