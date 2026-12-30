import {Box} from 'ff-kit'


/** 
 * Determines whether elements are inside the visible viewport
 * and optimizes visibility checks when the camera moves.
 */
export class ViewportCuller {

	/** Last view in scene coordinates. */
	private view: Box | null = null

	/** Remaining movement before an included or excluded box could change sides. */
	private safeDistance = Infinity

	/** Return true when existing graphics must be tested again, including offscreen ones. */
	update(view: Box | null): boolean {
		let previous = this.view
		this.view = view?.clone() ?? null
		
		if (!previous || !view) {
			this.safeDistance = Infinity
			return !!previous !== !!view
		}

		let distance = Math.max(
			Math.abs(previous.left - view.left),
			Math.abs(previous.right - view.right),
			Math.abs(previous.top - view.top),
			Math.abs(previous.bottom - view.bottom)
		)
		if (!distance) {
			return false
		}

		this.safeDistance -= distance
		if (this.safeDistance > 0) {
			return false
		}

		this.safeDistance = Infinity
		return true
	}

	/** Record a conservative margin for both retained and rejected bounds. */
	includes(box: Readonly<Box> | null): boolean {
		if (!this.view || !box) {
			return true
		}

		let distance = Math.max(
			this.view.left - box.right,
			box.left - this.view.right,
			this.view.top - box.bottom,
			box.top - this.view.bottom
		)

		this.safeDistance = Math.min(this.safeDistance, Math.abs(distance))
		return distance <= 0
	}
}
