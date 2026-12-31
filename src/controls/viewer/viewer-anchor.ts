import type {Direction, Matrix, Point} from 'ff-kit'
import type {PaintElement} from '../../core'
import {hasRunningTransition} from '../../transitions/removal'
import type {ViewerAnchorOptions} from './types'


/** Preserve specified element's world position after re-layout. */
export class ViewerAnchor {

	/** The element whose projected anchor stays fixed during layout. */
	readonly element: PaintElement

	/** The release policy for this anchor. */
	private readonly duration: ViewerAnchorOptions['duration']

	/** The anchor position within the local bounds of the element. */
	private direction: Direction

	/** The initial anchor position in view coordinates. */
	private fixed: Point

	/** Captures the projected anchor position before the layout changes. */
	constructor(
		element: PaintElement,
		direction: Direction,
		matrix: Matrix,
		options: ViewerAnchorOptions
	) {
		this.element = element
		this.direction = direction
		this.duration = options.duration ?? 'transition'
		this.fixed = this.project(matrix)
	}

	/** Project from the latest measured local geometry. */
	private project(matrix: Matrix): Point {
		let point = this.element.localBox!.anchorPointAt(this.direction)
		return matrix.transformPoint(this.element.worldTransform.transformPoint(point))
	}

	/** Return a new matrix without mutating the renderer snapshot. */
	correct(matrix: Matrix): Matrix {
		return matrix.translateBy(this.fixed.sub(this.project(matrix)))
	}

	/** Whether the anchor can be released after the scene presents its changes. */
	shouldRelease(): boolean {
		if (this.duration !== 'transition') {
			return this.duration === 'layout'
		}

		// Only playback on the anchored path can prolong camera correction.
		for (let node: PaintElement | null = this.element; node; node = node.parent) {
			if (hasRunningTransition(node)) {
				return false
			}
		}

		return true
	}
}
