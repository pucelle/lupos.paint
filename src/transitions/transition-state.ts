import {Matrix} from 'ff-kit'
import {PaintDirty} from '../core/dirty'


/** One effect's contribution. Coordinates x and y are in the parent's space. */
export interface TransitionFrame {
	/** Local alpha multiplier. */
	opacity?: number

	/** Local effect applied before the authored transform. */
	transform?: Matrix

	/** Horizontal and vertical offsets after placement. */
	x?: number
	y?: number

	/** Visible fraction of the authored path interval. */
	reveal?: number
}


/** Combine independent effects in declaration order without changing the authored properties. */
export class PaintTransitionState {

	/** A key identifies one effect even when several controllers target the same node. */
	readonly frames = new Map<object, TransitionFrame>()

	/** Effective local contributions. */
	opacity = 1
	transform: Matrix | null = null
	x = 0
	y = 0
	reveal = 1

	/** Recompute only on writes. Removal also invalidates the previous contribution. */
	update(key: object, frame: TransitionFrame | null): PaintDirty {
		if (frame) {
			this.frames.set(key, frame)
		}
		else {
			this.frames.delete(key)
		}

		let opacity = 1
		let transform: Matrix | null = null
		let x = 0
		let y = 0
		let reveal = 1

		for (let value of this.frames.values()) {
			opacity *= value.opacity ?? 1
			x += value.x ?? 0
			y += value.y ?? 0
			reveal *= value.reveal ?? 1

			if (value.transform) {
				transform = transform ? value.transform.multiply(transform) : value.transform.clone()
			}
		}

		let flags = PaintDirty.None
		if (this.opacity !== opacity) {
			flags |= PaintDirty.Opacity
		}
		if (this.x !== x || this.y !== y || (transform ? !this.transform?.equals(transform) : this.transform)) {
			flags |= PaintDirty.Transform
		}
		if (this.reveal !== reveal) {
			flags |= PaintDirty.RenderGeometry
		}

		this.opacity = opacity
		this.x = x
		this.y = y
		this.transform = transform
		this.reveal = reveal
		
		return flags
	}
}
