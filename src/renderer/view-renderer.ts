import {PaintInteraction} from './interaction/interaction'
import {Box, Coord, Point, ResizeWatcher} from 'ff-kit'
import type {LayoutSpacing, PaintElement, PaintRenderer, PaintScene} from '../core'
import type {PaintExportOptions} from './export-options'
import {FitBounds} from './helpers/fit-bounds'
import {fitContentBounds} from './helpers/export-bounds'
import {ViewDirty} from './view-dirty'
import {PaintViewport} from './viewport'


/** Presentation options local to one visual target. */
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


/** Shared lifecycle, sizing and view changes for renderers with a DOM host. */
export abstract class PaintViewRenderer<E extends ViewHost = ViewHost> implements PaintRenderer {

	/** Native target. Its DOM attachment is independent of scene membership. */
	readonly el: E

	/** Manual transforms take over from automatic fitting. */
	readonly viewport = new PaintViewport(flags => {
		if (flags === ViewDirty.Transform || flags === ViewDirty.None) {
			this.fitContent = false
			this.fitOnce = false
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

	/** Continuous fitting and pending one-time requests. */
	private fitting: boolean
	private fitOnce = false

	/** Snapshot of the configured fitting padding. */
	private inset: LayoutSpacing = 0

	/** Keep fitting independent of culling and offscreen native handles. */
	private fitted = new FitBounds()

	protected constructor(el: E, options: PaintViewRendererOptions = {}) {
		this.el = el
		this.syncSize = options.syncContainerSize ?? false
		this.backdrop = options.background ?? null
		this.cull = options.culling ?? true
		this.simplified = options.simplifyDetails ?? false
		this.fitting = options.fitContent ?? false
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

	get interactable() {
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
	get $readyForInput() {
		return this.ready && !this.failed && !!this.viewport.transform.getDeterminant()
	}

	/** Convert a browser client position into logical view coordinates. */
	abstract clientToView(point: Coord): Point | null

	/** Convert a logical position to browser client coordinates. */
	abstract viewToClient(point: Coord): Point | null

	/** Frontmost painted element at a logical view position. */
	abstract hitTest(point: Coord): PaintElement | null

	/** @internal Include the scene root for empty space inside this view. */
	$targetAt(point: Coord): PaintElement | null {
		if (!this.$readyForInput || !this.localBox.containsPoint(new Point(point.x, point.y))) {
			return null
		}

		return this.hitTest(point) ?? this.owner!.root
	}

	/** @internal Map native input or a boundary's related target. */
	$resolveEventTarget(target: EventTarget | null, point: Coord): PaintElement | null {
		return target === this.el ? this.$targetAt(point) : null
	}

	/** Capture a pointer on this view for a mounted element. */
	setPointerCapture(pointerId: number, element: PaintElement) {
		if (!this.input) {
			throw new Error('Pointer capture requires an interactive renderer.')
		}
		this.input.capture(pointerId, element)
	}

	/** Release a captured pointer if it is still held. */
	releasePointerCapture(pointerId: number) {
		this.input?.release(pointerId)
	}

	/** Logical capture target for a single pointer. */
	getPointerCapture(pointerId: number) {
		return this.input?.getCapture(pointerId) ?? null
	}

	/** Current attachment, or null when detached. */
	get scene() {
		return this.owner
	}

	/** Logical view size before any device scaling. */
	get width() {
		return this.size.width
	}

	/** Logical height in view units. */
	get height() {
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
	get syncContainerSize() {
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
	}

	/** Stop observing the parent while retaining the scene attachment. */
	remove() {
		this.input?.reset()
		this.el.remove()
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
	get background() {
		return this.backdrop
	}

	set background(value: string | null) {
		if (this.backdrop !== value) {
			this.backdrop = value
			this.invalidate(ViewDirty.Background)
		}
	}

	/** Reevaluate visibility without touching scene layout. */
	get culling() {
		return this.cull
	}

	set culling(value: boolean) {
		if (this.cull !== value) {
			this.cull = value
			this.invalidate(ViewDirty.Bounds)
		}
	}

	/** Replace text and images in this view only. */
	get simplifyDetails() {
		return this.simplified
	}

	set simplifyDetails(value: boolean) {
		if (this.simplified !== value) {
			this.simplified = value
			this.invalidate(ViewDirty.Redraw)
		}
	}

	/** Keep all painted bounds visible as the scene changes. */
	get fitContent() {
		return this.fitting
	}

	set fitContent(value: boolean) {
		if (this.fitting !== value) {
			this.fitting = value
			this.fitted.clear()

			if (value) {
				this.invalidate(ViewDirty.Bounds)
			}
		}
	}

	/** Logical insets for both one-time and continuous fitting. */
	get padding(): LayoutSpacing {
		return this.inset
	}

	set padding(value: LayoutSpacing) {
		if (value === this.inset) {
			return
		}

		this.inset = typeof value === 'number' ? value : Object.freeze([...value]) as LayoutSpacing
		if (this.fitting) {
			this.invalidate(ViewDirty.Bounds)
		}
	}

	/** Fit once during the next presentation, after queued layout and removals. */
	fitToContent() {
		this.fitOnce = true
		this.invalidate(ViewDirty.Bounds)
	}

	/** Refuse simultaneous attachment to another scene. */
	attach(scene: PaintScene) {
		if (this.owner && this.owner !== scene) {
			throw new Error('This renderer is already attached to another scene.')
		}

		this.owner = scene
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
			this.fitted.clear()
			this.dirty = ViewDirty.All
		}

		let changes = this.dirty
		this.dirty = ViewDirty.None
		this.failed = true

		if (this.fitting || this.fitOnce) {
			let fit = this.fitOnce || changes & (ViewDirty.Bounds | ViewDirty.Size)
			this.fitOnce = false

			let bounds = this.fitted.update(scene)
			if (bounds && (fit || this.fitted.changed)) {
				let target = this.viewport.bounds ?? this.localBox
				let matrix = fitContentBounds(bounds, target, this.padding)

				if (this.viewport.$setTransform(matrix)) {
					changes |= ViewDirty.Transform
				}
			}
		}

		if (!this.fitting && this.fitted.changed) {
			this.fitted.clear()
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
	}

	/** Release native state and observers without removing the supplied host. */
	clear() {
		this.ready = false
		this.input?.disconnect()
		this.input = undefined
		this.owner = null
		this.watchContainer()
		this.fitted.clear()
		this.failed = false
		this.dirty = ViewDirty.All
		this.reset()
	}

	/** Resolve pending layout and reject exports from a stale attachment. */
	protected async prepareExport(options: PaintExportOptions) {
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
