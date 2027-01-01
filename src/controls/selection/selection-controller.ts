import {EventFirer} from 'lupos'
import {Box, type Selections} from 'ff-kit'
import {ViewDragger, type ViewDragEvent} from '../drag'
import type {PaintView} from '../view'
import {SelectionRect} from './selection-rect'
import type {SelectionControllerEvents, SelectionEvent, SelectionMode, SelectionOptions} from './types'


/** To control rect selection. */
export class SelectionController<T> extends EventFirer<SelectionControllerEvents<T>> {

	/** Returns the selection for this sample relative to the initial snapshot. */
	static combine<T>(before: readonly T[], items: Iterable<T>, mode: SelectionMode): Set<T> {
		if (mode === 'replace') {
			return new Set(items)
		}

		let next = new Set(before)

		if (mode === 'add') {
			for (let item of items) {
				next.add(item)
			}
		}
		else if (mode === 'subtract') {
			for (let item of items) {
				next.delete(item)
			}
		}
		else {

			// Toggle each match once, even if the query returns duplicates.
			for (let item of new Set(items)) {
				if (!next.delete(item)) {
					next.add(item)
				}
			}
		}

		return next
	}

	/** Styleable selection decoration. */
	readonly rect: SelectionRect

	/** Owns the current pointer session. */
	readonly dragger: ViewDragger

	/** The view that owns the selection overlay and input. */
	private view: PaintView

	/** The model shared with application commands. */
	private selection: Selections<T>

	/** The spatial query supplied for this scene. */
	private query: SelectionOptions<T>['query']

	/** The initial selection, retained until the gesture ends. */
	private before?: ReturnType<Selections<T>['snapshot']>

	/** The combination policy chosen at the initial press. */
	private mode: SelectionMode = 'replace'

	/** Creates a selection tool for the scene currently attached to the view. */
	constructor(view: PaintView, options: SelectionOptions<T>) {
		super()

		let scene = view.renderer.scene
		if (!scene) {
			throw new Error('Selection requires an attached scene')
		}

		this.view = view
		this.selection = options.selection
		this.query = options.query
		this.rect = options.rect ?? new SelectionRect()
		this.rect.configure(options)

		view.on('disposed', this.dispose, this)
		view.renderer.on('detached', this.dispose, this)

		this.dragger = new ViewDragger(scene.root, {
			...options,
			view,
			$priority: 1,
			canStart: options.canStart ?? (event => event.button === 0
				&& event.target === scene.root
				&& (event.ctrlKey || event.metaKey || (view.viewer.options.panButton ?? 'left') !== 'left')),
		})

		this.dragger.on('started', event => this.start(event, options))
		this.dragger.on('moved', this.move, this)
		this.dragger.on('finished', event => this.fire('selection-finished', this.sample(event)))
		this.dragger.on('cancelled', this.cancel, this)
		this.dragger.on('ended', this.end, this)
	}

	/** Saves the original selection and resolves the mode once for the entire drag. */
	private start(drag: ViewDragEvent, options: SelectionOptions<T>) {
		this.before = this.selection.snapshot()
		let input = drag.originalEvent
		let additive = input.ctrlKey || input.metaKey || input.shiftKey

		this.mode = typeof options.mode === 'function'
			? options.mode(input)
			: options.mode ?? (additive ? 'add' : 'replace')

		if (!this.before) {
			return
		}

		this.rect.width = this.rect.height = 0
		this.view.overlay.mount(this.rect, 'scene')

		if (this.before) {
			this.fire('selection-started', this.sample(drag))
		}
	}

	/** Returns the scene bounds and pointer positions for one sample. */
	private sample(drag: ViewDragEvent): SelectionEvent<T> {
		return {
			box: Box.fromCoords(drag.startScenePoint, drag.scenePoint)!,
			startPoint: drag.startScenePoint,
			endPoint: drag.scenePoint,
			drag,
			selection: this.selection,
		}
	}

	/** Applies the current query relative to the selection at the start of the drag. */
	private move(drag: ViewDragEvent) {
		let event = this.sample(drag)
		this.rect.updateBox(event.box)

		let query = this.query
		let next = SelectionController.combine(this.before!.items, query(event.box), this.mode)

		// Both the query and selection listeners can cancel the drag synchronously.
		if (this.before) {
			this.selection.selectOnly(next)
		}

		if (this.before) {
			this.fire('selection-updated', event)
		}
	}

	/** Restores the initial selection before notifying cancellation listeners. */
	private cancel(drag: ViewDragEvent) {
		this.before!.restore()
		this.fire('selection-cancelled', this.sample(drag))
	}

	/** Removes the rectangle and releases the snapshot after either outcome. */
	private end() {
		this.rect.remove()
		this.before = undefined
		this.fire('selection-ended')
	}

	/** Restores an interrupted selection and releases input. */
	dispose() {
		this.view.off('disposed', this.dispose, this)
		this.view.renderer.off('detached', this.dispose, this)
		this.dragger.dispose()
		this.rect.remove()
	}
}
