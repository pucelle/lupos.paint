import type {Box, Point, Selections} from 'ff-kit'
import type {PaintPointerEvent} from '../../events'
import type {ViewDragEvent, EdgeScrollOptions} from '../drag'
import type {SelectionRect, SelectionRectOptions} from './selection-rect'


/** Represents how query results are combined with the initial selection. */
export type SelectionMode = 'replace' | 'add' | 'subtract' | 'toggle'


/** Represents one selection sample in scene coordinates. */
export interface SelectionEvent<T> {

	/** The scene bounds between the initial and current pointer positions. */
	box: Box

	/** The initial pointer position in scene coordinates. */
	startPoint: Point

	/** The current pointer position in scene coordinates. */
	endPoint: Point

	/** The drag sample that produced these bounds. */
	drag: ViewDragEvent

	/** The selection model shared with the application. */
	selection: Selections<T>
}


/** Represents the events emitted during rectangle selection. */
export interface SelectionControllerEvents<T> {

	/** Fired after the initial selection is saved and the rectangle is mounted. */
	'selection-started'(event: SelectionEvent<T>): void

	/** Fired after the query results have been applied to the selection. */
	'selection-updated'(event: SelectionEvent<T>): void

	/** Fired when the user completes the drag. */
	'selection-finished'(event: SelectionEvent<T>): void

	/** Fired after restoring the initial selection on cancellation. */
	'selection-cancelled'(event: SelectionEvent<T>): void

	/** Fired after the rectangle is removed following completion or cancellation. */
	'selection-ended'(): void
}


/** The application supplies a spatial query and its selection policy. */
export interface SelectionOptions<T> extends EdgeScrollOptions, SelectionRectOptions {

	/** The rectangle displayed while the pointer is dragging. */
	rect?: SelectionRect

	/** How the drag combines matching items with the initial selection. */
	mode?: SelectionMode | ((event: PaintPointerEvent) => SelectionMode)

	/** Selection model shared with application commands. */
	selection: Selections<T>

	/** Find items eligible for the given scene bounds. */
	query: (box: Box) => Iterable<T>

	/** Override the default modifier-assisted background drag. */
	canStart?: (event: PaintPointerEvent) => boolean
}
