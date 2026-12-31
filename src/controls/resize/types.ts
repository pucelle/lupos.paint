import type {Box, Direction, Size} from 'ff-kit'
import type {PaintElement} from '../../core'
import type {ResizeHandles, ResizeHandleOptions} from './resize-handles'


/** All constraints use the target's untransformed local coordinates. */
export interface ResizeConstraints {

	/** The minimum dimensions of the resized box in target-local units. */
	minSize?: Pick<Size, 'width' | 'height'>

	/** The maximum dimensions of the resized box in target-local units. */
	maxSize?: Pick<Size, 'width' | 'height'>

	/** The bounds that must remain inside the resized box. */
	minBox?: Box

	/** The outer bounds that must contain the resized box. */
	maxBox?: Box

	/** The required width divided by height. Nonpositive ratios are ignored. */
	aspectRatio?: number

	/** Whether resizing keeps the center fixed. Defaults to `false`. */
	centered?: boolean
}


/** Represents either an element in its local coordinates or a box in scene coordinates. */
type ResizeTarget =
	| {readonly element: PaintElement; readonly box?: never}
	| {readonly box: Box; readonly element?: never}


/** Configures resizing for exactly one `element` or `box` in the view. */
export type ResizeOptions = ResizeTarget & ResizeConstraints & ResizeHandleOptions & {

	/** The handles to mount in the view. Omitted styles retain their existing values. */
	handles?: ResizeHandles

	/** Returns detached artwork for preview mode, or `null` to show only the handles. */
	preview?: (event: ResizeEvent) => PaintElement | null

	/** The opacity of the preview group. Defaults to `0.5`. */
	previewOpacity?: number

	/** Returns overrides for this gesture once the resize direction is known. */
	getConstraints?: (event: ResizeEvent) => ResizeConstraints

	/** The update policy. Only `live` emits intermediate edits. Defaults to `preview`. */
	behavior?: 'preview' | 'live'
}


/** One proposed edit in target-local coordinates. */
export interface ResizeEvent {

	/** The active handle direction in target-local coordinates. */
	direction: Direction

	/** The original bounds at the start of the drag. */
	initialBox: Box

	/** The proposed bounds in the same coordinate space as `initialBox`. */
	box: Box
}


/** Represents the events emitted during resizing. */
export interface ResizeControllerEvents {

	/** Fired when the drag starts and the initial bounds are available. */
	'resize-started'(event: ResizeEvent): void

	/** Fired for each proposed change in live mode. */
	'resize-updated'(event: ResizeEvent): void

	/** Fired on release with the final proposed bounds. */
	'resize-finished'(event: ResizeEvent): void

	/** Fired when the drag is interrupted. Use `initialBox` to revert live edits. */
	'resize-cancelled'(event: ResizeEvent): void

	/** Fired after the preview is removed following completion or cancellation. */
	'resize-ended'(): void
}
