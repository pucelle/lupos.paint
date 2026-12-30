import {EventFirer} from 'lupos'
import type {PaintPointerEvent} from '../events'
import {PaintInteraction} from './interaction/interaction'
import {Box, Coord, Matrix, Point, ResizeWatcher} from 'ff-kit'
import type {LayoutSpacing, PaintElement, PaintRenderer, PaintScene} from '../core'
import type {PaintExportOptions} from './export-options'
import {ViewFitting} from './view-fitting'
import {ViewDirty} from './view-dirty'
import {PaintViewport} from './viewport'


/** Base options for renderer. */
export interface PaintViewRendererOptions {

	/** Delegate native input on this host. */
	interactable?: boolean

	/** Logical width, independent of bitmap resolution. */
	width?: number

	/** Logical height, independent of bitmap resolution. */
	height?: number

	/** Optional backdrop beneath the artwork. */
	background?: string | null

	/** Follow the content box of the host's parent. */
	syncContainerSize?: boolean

	/** Omit graphics outside the viewport. */
	culling?: boolean

	/** Use colored blocks for text and images in overview views. */
	simplifyDetails?: boolean

	/** Keep the complete scene centered and visible. */
	fitContent?: boolean

	/** Space reserved at each edge when fitting. */
	padding?: LayoutSpacing
}


/** Supported DOM hosts for visual targets. */
type ViewHost = SVGSVGElement | HTMLCanvasElement


/** Successful presentation after a rendering. */
export interface PaintViewPresentation {

	/** Renderer that completed the draw. */
	renderer: PaintViewRenderer

	/** Local presentation changes. */
	changes: ViewDirty

	/** Content changed independently of the viewport. */
	sceneChanged: boolean
}

/** Hooks for renderer-local controls. */
interface ViewEvents {

	/** Fired when pointer capture ends, even if the captured target has left the scene. */
	lostpointercapture(event: PaintPointerEvent): void

	rendered(frame: PaintViewPresentation): void
	attached(scene: PaintScene): void
	detached(): void
	removed(): void
	mounted(): void
}

/** Base class for other typed renderers. */
export abstract class PaintViewRenderer<E extends ViewHost = ViewHost> extends EventFirer<ViewEvents> implements PaintRenderer {

	/** @internal Correct a live anchor after layout without scheduling another draw. */
	$adjustView?: () => boolean

	/** Native target. Its DOM attachment is independent of scene membership. */
	readonly el: E

	/** Manual transforms take over from automatic fitting. */
	readonly viewport = new PaintViewport(flags => {
		if (flags === ViewDirty.Transform || flags === ViewDirty.None) {
			this.fitting.cancel()
		}

		this.invalidate(flags)
	})

	/** Scene receiving target-local presentation requests. */
	private owner: PaintScene | null = null

	/** Coalesced work, retained while this target is deferred. */
	private dirty = ViewDirty.All

	/** True after an interrupted draw until recovery succeeds. */
	private failed = false

	/** Logical dimensions, written to the native host only during presentation. */
	private size: Box

	/** Application-owned dimensions are untouched until sizing is requested. */
	protected managedSize = false

	/** Current parent observed by the shared resize watcher. */
	private container: Element | null = null

	/** Container sizing can also be enabled before DOM insertion. */
	private syncSize: boolean

	/** Backdrop behind the transformed drawing. */
	private backdrop: string | null

	/** Skip leaves outside the current visible bounds. */
	private cull: boolean

	/** Replace fine details in overview views. */
	private simplified: boolean

	/** The fitting state for this view's settled geometry. */
	private fitting = new ViewFitting(flags => this.invalidate(flags))

	protected constructor(el: E, options: PaintViewRendererOptions = {}) {
		super()

		this.el = el
		this.syncSize = options.syncContainerSize ?? false
		this.backdrop = options.background ?? null
		this.cull = options.culling ?? true
		this.simplified = options.simplifyDetails ?? false
		this.fitContent = options.fitContent ?? false
		this.padding = options.padding ?? 0
		this.enabled = options.interactable ?? false

		let width = options.width ?? (Number(el.getAttribute('width')) || el.clientWidth)
		let height = options.height ?? (Number(el.getAttribute('height')) || el.clientHeight)
		this.size = new Box(0, 0, width, height)

		if (options.width !== undefined || options.height !== undefined) {
			this.managedSize = true
			this.viewport.$resize(width, height)
		}
	}

	/** Enable native delegation independently of manual hit testing. */
	private enabled: boolean

	/** Active root connection for this view only. */
	private input?: PaintInteraction

	/** A deferred or failed frame cannot safely resolve live targets. */
	private ready = false

	get interactable(): boolean {
		return this.enabled
	}

	set interactable(value: boolean) {
		this.enabled = value
		this.connectInput()
	}

	/** Bind only once, including reattachment to a different scene. */
	private connectInput() {
		if (this.owner && this.enabled) {
			this.input ??= new PaintInteraction(this)
		}
		else {
			this.input?.disconnect()
			this.input = undefined
		}
	}

	/** @internal Suspend input until this view presents the latest scene. */
	$deferInput() {
		if (this.ready) {
			this.ready = false
			this.input?.reset(true)
		}
	}

	/** @internal No interaction against stale or collapsed views. */
	get $readyForInput(): boolean {
		return this.ready && !this.failed && !!this.viewport.transform.getDeterminant()
	}

	/** Logical view to browser pixels, independent of the scene camera. */
	abstract get viewToClientTransform(): Matrix | null

	/** Map client points, vectors or boxes into the logical view. */
	get clientToViewTransform(): Matrix | null {
		return this.viewToClientTransform?.tryInverse() ?? null
	}

	/** Compose before mapping a box so rotation expands its bounds only once. */
	get sceneToClientTransform(): Matrix | null {
		return this.viewToClientTransform?.multiplySelf(this.viewport.transform) ?? null
	}

	/** Map client geometry directly into scene coordinates for this renderer. */
	get clientToSceneTransform(): Matrix | null {
		return this.sceneToClientTransform?.tryInverse() ?? null
	}

	/** Convert a browser client position into logical view coordinates. */
	clientToView(point: Coord): Point | null {
		return this.clientToViewTransform?.transformPoint(point) ?? null
	}

	/** Convert a logical position to browser client coordinates. */
	viewToClient(point: Coord): Point | null {
		return this.viewToClientTransform?.transformPoint(point) ?? null
	}

	/** Convert a browser client position directly into scene coordinates. */
	clientToScene(point: Coord): Point | null {
		return this.clientToSceneTransform?.transformPoint(point) ?? null
	}

	/** Convert a scene position into browser client coordinates. */
	sceneToClient(point: Coord): Point | null {
		return this.sceneToClientTransform?.transformPoint(point) ?? null
	}

	/** Frontmost painted element at a logical view position. */
	abstract hitTest(point: Coord): PaintElement | null

	/** @internal Include the scene root for empty space inside this view. */
	$targetAt(point: Coord, scenePoint?: Point): PaintElement | null {
		if (!this.$readyForInput || !this.localBox.containsPoint(point instanceof Point ? point : new Point(point.x, point.y))) {
			return null
		}

		return this.pick(point, scenePoint) ?? this.owner!.root
	}

	/**
	 * Returns the element at the view coordinates, or `null` if nothing is hit.
	 * Native input can also supply a scene point.
	 */
	protected pick(point: Coord, _scenePoint?: Point): PaintElement | null {
		return this.hitTest(point)
	}

	/** @internal Map native input or a boundary's related target. */
	$resolveEventTarget(target: EventTarget | null, point: Coord, scenePoint?: Point): PaintElement | null {
		return target === this.el ? this.$targetAt(point, scenePoint) : null
	}

	/** Capture a pointer on this view for a mounted element. */
	setPointerCapture(pointerId: number, element: PaintElement) {
		if (!this.input) {
			throw new Error('Pointer capture requires an interactive renderer.')
		}
		this.input.capture(pointerId, element)
	}

	/** @internal Prevent the click following a recognized drag. */
	$suppressClick(pointerId: number) {
		this.input?.suppressClick(pointerId)
	}

	/** Release a captured pointer if it is still held. */
	releasePointerCapture(pointerId: number) {
		this.input?.release(pointerId)
	}

	/** Logical capture target for a single pointer. */
	getPointerCapture(pointerId: number): PaintElement | null {
		return this.input?.getCapture(pointerId) ?? null
	}

	/** Current attachment, or null when detached. */
	get scene(): PaintScene | null {
		return this.owner
	}

	/** Logical view size before any device scaling. */
	get width(): number {
		return this.size.width
	}

	/** Logical height in view units. */
	get height(): number {
		return this.size.height
	}

	/** Logical target rectangle, independent of explicit viewport limits. */
	get localBox(): Readonly<Box> {
		return this.size
	}

	/** Update automatic limits without modifying a deferred native frame. */
	resize(width: number, height: number) {
		if (this.managedSize && width === this.width && height === this.height) {
			return
		}

		this.managedSize = true
		this.size = new Box(0, 0, width, height)
		this.viewport.$resize(width, height)
		this.invalidate(ViewDirty.Size | ViewDirty.Bounds)
	}

	/** Observe the parent only while a scene owns this target. */
	get syncContainerSize(): boolean {
		return this.syncSize
	}

	set syncContainerSize(value: boolean) {
		this.syncSize = value
		this.watchContainer()
	}

	/** Move the host and switch size observation to its new parent. */
	appendTo(container: Element) {
		container.appendChild(this.el)
		this.watchContainer()
		this.fire('mounted')
	}

	/** Stop observing the parent while retaining the scene attachment. */
	remove() {
		this.input?.reset()
		this.el.remove()
		this.fire('removed')
		this.watchContainer()
	}

	/** Take an initial size and observe subsequent content-box changes. */
	private watchContainer() {
		let next = this.syncSize && this.owner ? this.el.parentElement : null
		if (this.container === next) {
			return
		}

		if (this.container) {
			ResizeWatcher.unwatch(this.container, this.onResize, this)
		}

		this.container = next
		
		if (next) {
			this.resize(next.clientWidth, next.clientHeight)

			if (typeof ResizeObserver !== 'undefined') {
				ResizeWatcher.watch(next, this.onResize, this)
			}
		}
	}

	/** Ignore delayed observations from a previous parent. */
	private onResize(entry: ResizeObserverEntry) {
		if (entry.target === this.container) {
			this.resize(entry.contentRect.width, entry.contentRect.height)
		}
	}

	/** Optional backdrop also inherited by exports. */
	get background(): string | null {
		return this.backdrop
	}

	set background(value: string | null) {
		if (this.backdrop !== value) {
			this.backdrop = value
			this.invalidate(ViewDirty.Background)
		}
	}

	/** Reevaluate visibility without touching scene layout. */
	get culling(): boolean {
		return this.cull
	}

	set culling(value: boolean) {
		if (this.cull !== value) {
			this.cull = value
			this.invalidate(ViewDirty.Bounds)
		}
	}

	/** Replace text and images in this view only. */
	get simplifyDetails(): boolean {
		return this.simplified
	}

	set simplifyDetails(value: boolean) {
		if (this.simplified !== value) {
			this.simplified = value
			this.invalidate(ViewDirty.Redraw)
		}
	}

	/** Keep all painted bounds visible as the scene changes. */
	get fitContent(): boolean {
		return this.fitting.fitContent
	}

	set fitContent(value: boolean) {
		this.fitting.fitContent = value
	}

	/** Logical insets for both one-time and continuous fitting. */
	get padding(): LayoutSpacing {
		return this.fitting.padding
	}

	set padding(value: LayoutSpacing) {
		this.fitting.padding = value
	}

	/** Fits the view once after pending layout and removals finish. */
	fitToContent() {
		this.fitting.fitToContent()
	}

	/** Refuse simultaneous attachment to another scene. */
	attach(scene: PaintScene) {
		if (this.owner && this.owner !== scene) {
			throw new Error('This renderer is already attached to another scene.')
		}

		this.owner = scene
		this.fire('attached', scene)
		this.connectInput()
		this.watchContainer()
	}

	/** Request a presentation for this target alone. */
	protected invalidate(flags = ViewDirty.Redraw) {
		this.dirty |= flags

		if (flags) {
			this.owner?.invalidateRenderer(this)
		}
	}

	/** Consume changes before drawing so reentrant writes survive the current frame. */
	render(scene: PaintScene) {
		if (this.owner !== scene) {
			this.attach(scene)
		}

		if (this.failed) {
			this.fitting.clear()
			this.dirty = ViewDirty.All
		}

		let changes = this.dirty
		this.dirty = ViewDirty.None
		this.failed = true

		changes = this.fitting.update(scene, this.viewport, this.localBox, changes)

		if (this.$adjustView?.()) {
			changes |= ViewDirty.Transform
		}

		this.draw(scene, changes)
		this.failed = false
		this.ready = true

		if (this.$readyForInput) {
			this.input?.refresh()
		}
		else {
			this.input?.reset()
		}

		this.fire('rendered', {
			renderer: this,
			changes,
			sceneChanged: !!(scene.dirtyNodes.size || scene.removedNodes.size),
		})
	}

	/** Release native state and observers without removing the supplied host. */
	clear() {
		this.ready = false
		this.input?.disconnect()
		this.input = undefined
		this.owner = null
		this.fire('detached')
		this.watchContainer()
		this.fitting.clear()
		this.failed = false
		this.dirty = ViewDirty.All
		this.reset()
	}

	/** Resolve pending layout and reject exports from a stale attachment. */
	protected async prepareExport(options: PaintExportOptions): Promise<PaintElement> {
		let scene = this.owner
		if (!scene) {
			throw new Error('Export requires an attached scene.')
		}

		await scene.untilRendered()

		if (scene !== this.owner) {
			throw new Error('The renderer was detached during export.')
		}

		let root = options.root ?? scene.root
		if (root.scene !== scene) {
			throw new Error('Export root must belong to the attached scene.')
		}

		return root
	}

	/** Present scene and view changes together. */
	protected abstract draw(scene: PaintScene, changes: ViewDirty): void

	/** Forget backend-specific state. */
	protected abstract reset(): void

	/** Create an independent downloadable snapshot. */
	abstract exportBlob(options?: PaintExportOptions): Promise<Blob>
}
