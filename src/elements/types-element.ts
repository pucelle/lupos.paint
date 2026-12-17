import {Box, Matrix} from 'math'
import {PaintElement} from '../core/base'
import {PaintClipPathElement, PaintLinearGradientElement, PaintMaskElement, PaintPatternElement, PaintRadialGradientElement} from '.'
import {PaintMouseEvent, PaintPointerEvent, PaintTouchEvent, PaintWheelEvent} from '../core/event'
import {PaintTransformableData} from './types-data'


export type FlexDirection = 'row' | 'column' | 'row-reverse' | 'column-reverse'
export type FlexJustifyContent = 'start' | 'end' | 'center'
export type FlexAlignItems = 'start' | 'end' | 'center' | 'stretch'

/**  Position from comparing result of two nodes. */
export const enum PaintNodePosition {

	/** Element 1 equals element 2.  */
	Equals = 0,

	/** One of the elements is disconnected, or at different papers. */
	NotComparable = 1,

	/** Element 1 is in the preceding of element 2. */
	Preceding = 2,

	/** Element 1 is in the following of element 2. */
	Following = 4,

	/** Element 1 contains element 2. */
	Contains = 8,

	/** Element 1 is contained by element 2. */
	ContainedBy = 16,
}


/** 
 * Element type.
 * Elements like `<group>` have type = `Parent | Graphic`.
 */
export const enum PaintElementType {

	/** Comment node. */
	Comment = 0,

	/** Control node. */
	Control = 1,

	/** Reference type element must in the preceding position of where it got referenced. */
	Reference = 2,

	/** Graphic type element are elements that can be rendered. */
	Graphic = 4,

	/** Layout type element will process position of child elements. */
	Layout = 8,

	/** Transition type element can be used to play transform or opacity transition. */
	Transition = 16,

	/** Path type element have a path related. */
	Path = 32,

	/** Parent type element that can have children. */
	Parental = 64,

	/** Group element. */
	Group = 128,

	/** As a component, can render, extends from `<Group>`. */
	Component = 256,
}





/** Paint elements supported event types. */
export interface PaintGraphicEvents extends PaintInteractEvents, PaintLifeCycleEvents {}

/** Paint elements supported interact event types. */
export interface PaintInteractEvents {

	'click': (e: PaintMouseEvent) => void
	'dblclick': (e: PaintMouseEvent) => void

	'mouseenter': (e: PaintMouseEvent) => void
	'mouseleave': (e: PaintMouseEvent) => void
	'mousemove': (e: PaintMouseEvent) => void
	'mousedown': (e: PaintMouseEvent) => void
	'mouseup': (e: PaintMouseEvent) => void
	'mouseover': (e: PaintMouseEvent) => void
	'mouseout': (e: PaintMouseEvent) => void

	'pointerenter': (e: PaintPointerEvent) => void
	'pointerleave': (e: PaintPointerEvent) => void
	'pointermove': (e: PaintPointerEvent) => void
	'pointerdown': (e: PaintPointerEvent) => void
	'pointerup': (e: PaintPointerEvent) => void
	'pointerover': (e: PaintPointerEvent) => void
	'pointerout': (e: PaintPointerEvent) => void
	'pointercancel': (e: PaintPointerEvent) => void

	'contextmenu': (e: PaintMouseEvent) => void
	'wheel': (e: PaintWheelEvent) => void

	'touchstart': (e: PaintTouchEvent) => void
	'touchmove': (e: PaintTouchEvent) => void
	'touchend': (e: PaintTouchEvent) => void
	'touchcancel': (e: PaintTouchEvent) => void
}

/** Paint elements supported life cycle event types. */
export interface PaintLifeCycleEvents extends UpdatableEvents {

	/** 
	 * After properties assigned, and child elements created.
	 * Child elements will soon fire `created` event.
	 * Fired for only once.
	 */
	'created': () => void

	/** 
	 * After element was just inserted into paper.
	 * Child elements will soon fire `connected` event.
	 */
	'connected': () => void
 
	/** 
	 * After element was just removed from paper.
	 * Child elements will soon fire `disconnected` event.
	 */
	'disconnected': () => void

	/** 
	 * After every time all the data and child elements updated.
	 * Child elements will soon fire `updated` event.
	 */
	'updated': () => void

	/** 
	 * After every time element update it's placement.
	 * Includes layout, sizes, boxes.
	 * Only placeable elements can fire this event.
	 */
	'placed': () => void
}

/** Graphic element reference properties. */
export interface PaintReferenceProperties {

	/** Mask current element, keep white areas, remove black areas. */
	mask: PaintMaskElement | null

	/** Clip current element, keep content inside the path. */
	clipPath: PaintClipPathElement | null
	
	/** Stroke by gradient / pattern. */
	strokeBy: PaintPatternElement | PaintLinearGradientElement | PaintRadialGradientElement | null
	
	/** Fill by gradient / pattern. */
	fillBy: PaintPatternElement | PaintLinearGradientElement | PaintRadialGradientElement | null
}

/** Minimum and maximum sizes without limitation. */
export interface IntrinsicSizes {
	minWidth: number
	minHeight: number
	maxWidth: number
	maxHeight: number
}

/** 
 * That can have any space and a local box.
 * For graphic or reference context element.
 */
export interface Placeable {

	/** 
	 * Whether not expandable, so cant expand parent box.
	 * Not affect parent local bounding box.
	 * Default value is `true`.
	 */
	expandless: boolean

	/** 
	 * Whether need to update placement.
	 * This property is used to avoid parent layout triggers child offset,
	 * then triggers parent update placement again.
	 */
	needsUpdatePlacement: boolean

	/** 
	 * Box of current element, in local origin.
	 * local box is not affected by transition transform, and stroking width.
	 * Readonly outside.
	 */
	localBox: Readonly<Box>

	/** 
	 * Box of current element, in local origin.
	 * local bounding box is always affected by transform, and stroking width.
	 * Use it for bounding box test and out-of-view cutting.
	 * Readonly outside.
	 */
	localBoundingBox: Readonly<Box>

	/** 
	 * `localBoundingBox` after apply self transform,
	 * equals bounding box in parent origin.
	 * Readonly outside.
	 */
	transformedBoundingBox: Readonly<Box>

	/** 
	 * Will update placement later.
	 * Should set `needsUpdatePlacement` to `true` if not yet inside.
	 */
	willUpdatePlacement(): void

	/** 
	 * Update placement properties:
	 * include intrinsic sizes and local box.
	 * All the child elements have updated placement recently.
	 * Knows that element is always connected at this time.
	 * Updating placement will broadcast placement to descent.
	 */
	updatePlacement(): void

	/** 
	 * After changes layout offset manually,
	 * can call this to update boxes and sizes to make the layout fine.
	 * After refined, minimum and maximum layout intrinsic sizes become collapsed.
	 * Refining placement will also broadcast placement to descendants.
	 */
	refinePlacement(): void

	/** 
	 * Update all boxes.
	 * Normally should update after intrinsic sizes.
	 * If `quietly`, it shouldn't cause parent to be updated.
	 */
	updateBoxes(quietly?: boolean): void

	/** 
	 * Update `localBox` property,
	 * after self updated or child `localBox` updated.
	 * Child layout transform update should also matter.
	 */
	__updateLocalBox(quietly: boolean): void

	/** 
	 * Update `localBoundingBox` property,
	 * after self updated or child `localBox` / `transform` updated.
	 */
	__updateLocalBoundingBox(quietly: boolean): void

	/** 
	 * Update `transformedBoundingBox` property,
	 * after self updated or child `localBox` / `transform` updated.
	 * or after self transform updated.
	 */
	__updateTransformedBoundingBox(quietly: boolean): void
	
	/** 
	 * Make local box, may return a empty box.
	 * Overwrite it in sub classes.
	 * No need to detect whether hidden inside.
	 */
	__makeLocalBox(): Readonly<Box>

	/** 
	 * Make local bounding box, may return a empty box.
	 * May overwrite it in sub classes.
	 * No need to detect whether hidden inside.
	 */
	__makeLocalBoundingBox(): Readonly<Box>

	/** 
	 * Make transformed local bounding box, may return a empty box.
	 * May overwrite it in sub classes.
	 * No need to detect whether hidden inside.
	 */
	__makeTransformedLocalBoundingBox(): Readonly<Box>
}


/** That can be transformed. */
export interface Transformable extends PaintTransformableData {

	/** Transform property that will apply to local coordinate. */
	transform: Readonly<Matrix>

	/** 
	 * Composite Transform Matrix that will transfer local coordinates to page origin based,
	 * by multiply transform across each ancestral elements.
	 * It's current state and is affected by transition elements.
	 */
	currentTransform: Matrix

	/** 
	 * Composite opacity after multiply of opacity properties across each ancestral elements.
	 * It's current state and is affected by transition elements.
	 */
	currentOpacity: number

	/** 
	 * Composite Transform Matrix that will transfer local coordinates to page origin based.
	 * It's the final state after all transitions ended.
	 */
	targetTransform: Matrix

	/** 
	 * Composite opacity after multiply of opacity properties across each ancestral elements.
	 * It's the final state after all transitions ended.
	 */
	targetOpacity: number

	/** 
	 * Calc composite matrix and opacity for current element, at paper origin.
	 * and apply recurively to all descendant elements.
	 */
	__updateCompositePropertiesFrom(): void

	/** 
	 * After all layout procession complete,
	 * multiply transform and layout offset of each element level recurively,
	 * and then apply this matrix to use it to convert local coordinate to page origin based.
	 */
	__applyCurrentMatrix(matrix: Matrix): void

	/** 
	 * Multiply opacity of each element level recurively,
	 * and then apply this opacity to element.
	 */
	__applyCurrentOpacity(opacity: number): void

	/** 
	 * After all layout procession complete,
	 * multiply transform and layout offset of each element level recurively,
	 * and then apply this matrix to use it to convert local coordinate to page origin based.
	 * Exclude transition elements.
	 */
	__applyTargetTransformMatrix(matrix: Matrix): void

	 /** 
	  * Multiply opacity of each element level recurively,
	  * and then apply this opacity to element.
	  * Exclude transition elements.
	  */
	__applyTargetOpacity(opacity: number): void
}


/** Layoutable element, include graphic and layout element. */
export interface Layoutable {

	/** 
	 * Get intrinsic sizes, it's the sizes that without any limitation.
	 * Include minimum width / height, and maximum width / height.
	 * The sizes should include padding values.
	 * Readonly outside, and for only internal usage.
	 * Note cant set both `maxWidth` and `maxHeight` to finite values.
	 */
	intrinsicSizes: Readonly<IntrinsicSizes>

	/** Update `intrinsicSizes` property, after any child's intrinsic sizes changed. */
	updateIntrinsicSizes(): void

	/** 
	 * Make `intrinsicSizes` property.
	 * Overwrite it for sub classes.
	 * No need to detect whether current element is hidden inside it.
	 */
	__makeIntrinsicSizes(): IntrinsicSizes

	/** 
	 * Apply padidng size that come from parent layout procession.
	 * should update `layoutSize` inside it.
	 * Beware, if should update `localBox` inside, it must not cause parent to be updated.
	 */
	applyLayoutSize(width: number | null, height: number | null): void
}
