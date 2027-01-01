import {Box} from 'ff-kit'


/** A bitmap with its origin in the destination's physical pixel grid. */
export class CanvasSurface {

	/** Returns whole-pixel bounds with one extra pixel per side for antialiasing. */
	static getPixelBounds(box: Box): Box {
		let left = Math.floor(box.x) - 1
		let top = Math.floor(box.y) - 1

		return new Box(left, top, Math.ceil(box.right) + 1 - left, Math.ceil(box.bottom) + 1 - top)
	}

	/** Native drawing target. */
	readonly el: HTMLCanvasElement

	/** The canvas context whose drawing state is scoped to each frame and isolated effect. */
	readonly context: CanvasRenderingContext2D

	/** Integer origin of an isolated subtree. */
	x = 0
	y = 0

	constructor(el: HTMLCanvasElement) {
		let context = el.getContext('2d')
		if (!context) {
			throw new Error('Canvas rendering requires a 2D drawing context.')
		}

		this.el = el
		this.context = context
	}

	/** Assigning even an unchanged dimension destroys retained pixels. */
	resize(width: number, height: number) {
		if (this.el.width !== width) {
			this.el.width = width
		}
		
		if (this.el.height !== height) {
			this.el.height = height
		}
	}

	/** Release backing storage for a discarded temporary surface. */
	dispose() {
		this.el.width = 0
		this.el.height = 0
	}
}
