import {VIEWS} from './view-registry'
import {EventFirer} from 'lupos'
import type {KeyReceiverOptions, ShortcutKeys} from 'ff-kit'
import type {PaintViewRenderer} from '../renderer'
import {Viewer, type ViewerOptions} from './viewer'
import {ViewInput} from './view-input'
import {ViewInteractions} from './view-interactions'
import {PaintOverlay} from './view-overlay'


export {ViewInput, ViewInteractions, PaintOverlay}


/** Optional editing controls for a renderer. */
export interface PaintViewOptions {

	/** The camera settings. Set to `false` to disable native navigation. */
	viewer?: ViewerOptions | false

	/** Start with controls enabled. */
	enabled?: boolean

	/** Keyboard scope, including related editor surfaces. Defaults to this view. */
	input?: KeyReceiverOptions

	/** Bind native shortcuts to the input channel. */
	shortcuts?: boolean
}


/** Represents the input and camera controls for one renderer. */
export class PaintView extends EventFirer<{disposed(): void}> {

	/** Resolve the view associated with a content or overlay renderer. */
	static of(renderer: PaintViewRenderer): PaintView | undefined {
		return VIEWS.get(renderer)
	}

	/** Main renderer, owned by the caller. */
	readonly renderer: PaintViewRenderer

	/** The camera used for programmatic and interactive navigation. */
	readonly viewer: Viewer

	/** The keyboard input receiver for the renderer host. */
	readonly input: ViewInput

	/** The coordinator that assigns each pointer to a single gesture. */
	readonly interactions = new ViewInteractions()

	/** Decorations are allocated on demand. */
	private _overlay?: PaintOverlay

	/** The function that removes this view's renderer listeners. */
	private releaseRendererListeners: () => void

	/** The original interaction setting restored on disposal. */
	private originalInteractable: boolean

	/** Whether the caller has enabled the view. */
	private _enabled = false

	/** Whether the renderer can receive input before its first removal or after remounting. */
	private mounted = true

	/** The document receiving input, or `undefined` while controls are suspended. */
	private inputDocument?: Document

	/** Whether this view has been disposed. */
	private disposed = false

	/** Creates a view for a renderer that has no other control owner. */
	constructor(renderer: PaintViewRenderer, options: PaintViewOptions = {}) {
		super()

		if (VIEWS.has(renderer)) {
			throw new Error('This renderer already has a view')
		}

		this.renderer = renderer
		this.originalInteractable = renderer.interactable
		this.input = new ViewInput(renderer, options.input)
		this.input.shortcutsEnabled = options.shortcuts !== false
		this.viewer = new Viewer(this, options.viewer)
		this.input.on('keydown', this.escape, this)

		VIEWS.set(renderer, this)

		this.releaseRendererListeners = renderer.onMany({
			attached: this.sync,
			detached: this.sync,
			mounted: this.mount,
			removed: this.remove,
		}, this)

		this.enabled = options.enabled ?? true
	}

	/** Share the input receiver's lazy shortcut bindings. */
	get shortcuts(): ShortcutKeys {
		return this.input.shortcuts
	}

	/** Cancel active editing unless a shortcut already handled Escape. */
	private escape(event: KeyboardEvent) {
		if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) {
			this.interactions.cancel()
			this.viewer.cancel()
		}
	}

	/** The SVG overlay, created on first access. */
	get overlay(): PaintOverlay {
		if (this.disposed) {
			throw new Error('Disposed paint view')
		}

		if (!this._overlay) {
			this._overlay = new PaintOverlay(this.renderer)

			let renderer = this._overlay.renderer
			VIEWS.set(renderer, this)
			renderer.el.addEventListener('mousedown', this.keepFocus)
			
			this.syncOverlay(!!this.inputDocument)
		}

		return this._overlay
	}

	/** Keeps keyboard focus on the editing host when pressing an overlay handle. */
	private keepFocus(event: MouseEvent) {
		event.preventDefault()
	}

	/** Suspend interaction without removing the document. */
	get enabled(): boolean {
		return this._enabled && !this.disposed
	}

	/** Enables or suspends input without removing the document. */
	set enabled(value: boolean) {
		this._enabled = value
		this.sync()
	}

	/** Native focus can move between layers during capture. */
	private cancelInteractions = () => this.interactions.cancel()

	/** Follow host reattachment. */
	private mount() {
		this.mounted = true
		this._overlay?.$mount()
		this.sync()
	}

	/** Suspend on DOM removal. */
	private remove() {
		this.mounted = false
		this._overlay?.renderer.remove()
		this.sync()
	}

	/** Updates input ownership when the renderer changes scene, host or document. */
	private sync() {
		let active = this.enabled && this.mounted && !!this.renderer.scene
		let document = active ? this.renderer.el.ownerDocument : undefined
		let previous = this.inputDocument

		if (document !== previous) {
			this.inputDocument = document
			previous?.defaultView?.removeEventListener('blur', this.cancelInteractions)

			if (document) {
				document.defaultView?.addEventListener('blur', this.cancelInteractions)
				this.input.connect()

				// Moving between documents preserves the camera and its scene listeners.
				if (!previous) {
					this.viewer.$connect()
				}
			}
			else {
				this.interactions.cancel()
				this.input.disconnect()
				this.viewer.$disconnect()
			}

			this.syncOverlay(active)
		}

		this.renderer.interactable = this.disposed ? this.originalInteractable : active
	}

	/** Keeps the editing surface visible and interactive only while the view is active. */
	private syncOverlay(active: boolean) {
		if (this._overlay) {
			this._overlay.renderer.el.style.display = active ? '' : 'none'
			this._overlay.renderer.interactable = active
		}
	}

	/** Leave renderer membership and DOM ownership unchanged. */
	dispose() {
		if (this.disposed) {
			return
		}

		this.disposed = true
		this.sync()
		this.releaseRendererListeners()
		this.fire('disposed')

		if (this._overlay) {
			let renderer = this._overlay.renderer
			renderer.el.removeEventListener('mousedown', this.keepFocus)
			VIEWS.delete(renderer)
			this._overlay.dispose()
		}

		this.input.dispose()
		VIEWS.delete(this.renderer)
	}
}
