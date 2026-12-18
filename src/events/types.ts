import type {PaintGestureEventMap} from './gesture-events'
import type {PaintMouseEvent, PaintPointerEvent, PaintWheelEvent, PaintTouchEvent} from './element-event'


/** Geometry used for an element's own hit, independent of its children. */
export type PaintHitTestMode = 'auto' | 'bounds' | 'fill' | 'stroke' | 'none'


/** Input events delivered through the same listeners as component events. */
export interface PaintInteractEvents extends PaintGestureEventMap {
	click(event: PaintMouseEvent): void
	dblclick(event: PaintMouseEvent): void
	contextmenu(event: PaintMouseEvent): void
	mousedown(event: PaintMouseEvent): void
	mouseup(event: PaintMouseEvent): void
	mousemove(event: PaintMouseEvent): void
	mouseover(event: PaintMouseEvent): void
	mouseout(event: PaintMouseEvent): void
	mouseenter(event: PaintMouseEvent): void
	mouseleave(event: PaintMouseEvent): void

	pointerdown(event: PaintPointerEvent): void
	pointermove(event: PaintPointerEvent): void
	pointerup(event: PaintPointerEvent): void
	pointercancel(event: PaintPointerEvent): void
	pointerenter(event: PaintPointerEvent): void
	pointerleave(event: PaintPointerEvent): void
	pointerover(event: PaintPointerEvent): void
	pointerout(event: PaintPointerEvent): void
	gotpointercapture(event: PaintPointerEvent): void
	lostpointercapture(event: PaintPointerEvent): void

	wheel(event: PaintWheelEvent): void

	touchstart(event: PaintTouchEvent): void
	touchmove(event: PaintTouchEvent): void
	touchend(event: PaintTouchEvent): void
	touchcancel(event: PaintTouchEvent): void
}
