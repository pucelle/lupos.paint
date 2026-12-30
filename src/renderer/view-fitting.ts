import {snapshotSpacing} from '../core/spacing'
import type {Box} from 'ff-kit'
import type {LayoutSpacing, PaintScene} from '../core'
import {FitBounds} from './helpers/fit-bounds'
import {fitContentBounds} from './helpers/export-bounds'
import {ViewDirty} from './view-dirty'
import type {PaintViewport} from './viewport'


/** 
 * It helps to automatically adjusts the camera's zoom and position
 * so that the entire scene fits inside the viewport.
 */
export class ViewFitting {

	/** The callback that schedules a view update when fitting options change. */
	private invalidate: (flags: ViewDirty) => void

	/** Whether the camera follows changes to the artwork and available space. */
	private continuous = false

	/** Whether a single fit is pending, independently of continuous fitting. */
	private fitOnce = false

	/** Snapshot of the configured fitting padding. */
	private inset: LayoutSpacing = 0

	/** Keep fitting independent of culling and offscreen native handles. */
	private bounds = new FitBounds()

	constructor(invalidate: (flags: ViewDirty) => void) {
		this.invalidate = invalidate
	}

	/** Keep all painted bounds visible as the scene changes. */
	get fitContent(): boolean {
		return this.continuous
	}

	set fitContent(value: boolean) {
		if (this.continuous !== value) {
			this.continuous = value
			this.bounds.clear()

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

		this.inset = snapshotSpacing(value)
		if (this.continuous) {
			this.invalidate(ViewDirty.Bounds)
		}
	}

	/** Fit once during the next presentation, after queued layout and removals. */
	fitToContent() {
		this.fitOnce = true
		this.invalidate(ViewDirty.Bounds)
	}

	/** Cancels future fits, even when the caller assigns the current camera matrix. */
	cancel() {
		this.fitContent = false
		this.fitOnce = false
	}

	/** Clears the cached geometry after detachment or a failed draw. */
	clear() {
		this.bounds.clear()
	}

	/** Fits the camera in the current frame without scheduling another draw. */
	update(scene: PaintScene, viewport: PaintViewport, box: Readonly<Box>, changes: ViewDirty): ViewDirty {
		if (!this.continuous && !this.fitOnce) {
			return changes
		}

		let force = this.fitOnce || changes & (ViewDirty.Bounds | ViewDirty.Size)
		this.fitOnce = false

		let source = this.bounds.update(scene)
		if (source && (force || this.bounds.changed)) {
			let matrix = fitContentBounds(source, viewport.bounds ?? box, this.padding)
			
			if (viewport.$setTransform(matrix)) {
				changes |= ViewDirty.Transform
			}
		}

		if (!this.continuous) {
			this.bounds.clear()
		}

		return changes
	}
}
