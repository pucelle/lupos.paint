import {type Box, Matrix} from 'ff-kit'
import {EventFirer} from 'lupos'
import type {PaintGroup} from '../../core'
import {ResizeHandles} from './resize-handles'
import {ViewDragger, type ViewDragEvent} from '../drag'
import type {PaintView} from '../view'
import {PaintOverlay} from '../view-overlay'
import {resizeBox} from './resize-box'
import type {ResizeOptions, ResizeConstraints, ResizeEvent, ResizeControllerEvents} from './types'


/** Coordinates resizing in target-local units with fixed-size handles in the view. */
export class ResizeController extends EventFirer<ResizeControllerEvents> {

	/** The handles displayed in view coordinates. */
	readonly handles: ResizeHandles

	/** The dragger that captures presses on enabled handles and edges. */
	readonly dragger: ViewDragger

	/** The temporary scene layer containing the preview artwork. */
	private preview?: PaintGroup

	/** The constraints resolved at the start of the current gesture. */
	private constraints: ResizeConstraints = {}

	/** The view whose overlay hosts the handles and preview. */
	private view: PaintView

	/** The resize target, visual settings and gesture policy. */
	private options: ResizeOptions

	/** The latest proposed resize, or `undefined` between gestures. */
	private current?: ResizeEvent

	/** The target-to-scene transform held fixed throughout a drag. */
	private world = Matrix.i()

	/** The inverse used to convert scene displacement to target-local units during a drag. */
	private inverseWorld!: Matrix

	/** Mounts the resize handles and begins following the target in this view. */
	constructor(view: PaintView, options: ResizeOptions) {
		super()

		this.view = view
		this.options = options

		this.handles = options.handles ?? new ResizeHandles()
		this.handles.configure(options)

		view.overlay.mount(this.handles, 'view')

		view.on('disposed', this.dispose, this)
		view.renderer.on('rendered', this.refresh, this)

		this.dragger = new ViewDragger(this.handles, {
			$priority: 3,
			canStart: event => event.button === 0 && this.handles.directions.has(event.target),
		})

		this.dragger.on('started', this.start, this)
		this.dragger.on('moved', this.move, this)
		this.dragger.on('finished', () => this.fire('resize-finished', this.current!))

		this.dragger.on('cancelled', () => {
			if (this.current) {
				this.fire('resize-cancelled', this.current)
			}
		})

		this.dragger.on('ended', () => {
			PaintOverlay.$removePreview(this.preview)
			this.preview = undefined
			this.current = undefined
			this.refresh()
			this.fire('resize-ended')
		})

		this.refresh()
	}

	/** Returns the element’s local bounds or the supplied scene box. */
	private get box(): Readonly<Box> | null {
		return this.options.box ?? this.options.element.localBox
	}

	/** Retain the initial coordinate system throughout a live edit. */
	private start(event: ViewDragEvent) {
		let initialBox = this.box!.clone()
		let direction = this.handles.directions.get(event.target)!

		this.current = {initialBox, direction, box: initialBox.clone()}
		this.inverseWorld = this.world.inverse()

		let {minSize, maxSize, minBox, maxBox, aspectRatio, centered} = this.options

		this.constraints = {
			minSize,
			maxSize,
			minBox,
			maxBox,
			aspectRatio,
			centered,
			...this.options.getConstraints?.(this.current),
		}

		if (this.current && this.options.behavior !== 'live' && this.options.preview) {
			let artwork = this.options.preview(this.current)
			if (this.current && artwork && !artwork.scene && !artwork.parent) {
				this.preview = this.view.overlay.createLayer('scene')
				this.preview.opacity = this.options.previewOpacity ?? 0.5
				PaintOverlay.$mountElement(this.preview, artwork)
				this.refresh()
			}
		}

		if (this.current) {
			this.fire('resize-started', this.current)
		}
	}

	/** Shift locks the starting ratio and Alt resizes around the center. */
	private move(event: ViewDragEvent) {
		let {initialBox, direction} = this.current!
		let offset = this.inverseWorld.transformVector(event.sceneOffset)
		let constraints = this.constraints
		let {altKey, shiftKey} = event.originalEvent

		// Modifier keys apply to this sample only.
		if (altKey || shiftKey) {
			constraints = {
				...constraints,
				centered: altKey || constraints.centered,
				aspectRatio: shiftKey && initialBox.height
					? initialBox.width / initialBox.height
					: constraints.aspectRatio,
			}
		}

		let box = resizeBox(initialBox, direction, offset, constraints)
		this.current = {direction, initialBox, box}
		this.refresh()
		if (this.current && this.options.behavior === 'live') {
			this.fire('resize-updated', this.current)
		}
	}

	/** Updates the handles and preview after geometry changes or external box edits. */
	refresh() {
		let element = this.options.element
		let box = this.current?.box ?? this.box
		let eligible = !element
			|| element.scene === this.view.renderer.scene
			&& element.worldVisible
			&& !!element.worldTransform.getDeterminant()

		this.handles.visible = !!box && eligible

		if (!box || !eligible) {
			this.dragger.cancel()
			return
		}

		if (!this.current && element) {
			this.world.copyFrom(element.worldTransform)
		}

		if (this.preview && this.current) {
			let initial = this.current.initialBox
			if (initial.width && initial.height) {
				let transform = Matrix.fromBoxPair(initial, box)
				this.preview.transform = this.world.multiply(transform)
			}
		}

		this.handles.updateBox(box, this.view.renderer.viewport.transform.multiply(this.world))
	}

	/** Cancels any active resize and removes the handles from the view. */
	dispose() {
		this.view.off('disposed', this.dispose, this)
		this.dragger.dispose()
		this.view.renderer.off('rendered', this.refresh, this)
		this.handles.remove()
	}
}
