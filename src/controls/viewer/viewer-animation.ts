import {FrameLoop, getEasingFunction, type PerFrameTransitionEasingName} from 'lupos'
import {MathUtils, Matrix, NumberUtils} from 'ff-kit'


/** Represents an interactive transform applied to the initial view matrix. */
export interface InteractiveTransform {

	/** Applies the cumulative transform while the interaction is active. */
	update: (transform: Matrix) => void

	/** Ends the interaction if it is still active. */
	end: () => void
}


/** Do smooth camera movement and zoom. */
export class ViewerAnimation {

	/** Interpolates the camera along the shortest rotation without collapsing its axes. */
	static interpolate(start: Matrix, end: Matrix, t: number): Matrix {
		let a = Math.atan2(start.b, start.a)
		let b = Math.atan2(end.b, end.a)
		let angle = a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t
		let from = start.rotate(-a)
		let to = end.rotate(-b)
		let next = Matrix.i()

		for (let key of ['a', 'c', 'd'] as const) {
			next[key] = MathUtils.mix(from[key], to[key], t)
		}

		next.rotateSelf(angle)
		next.e = MathUtils.mix(start.e, end.e, t)
		next.f = MathUtils.mix(start.f, end.f, t)

		return next
	}

	/** The destination of the current animation, if any. */
	target?: Matrix

	/** The frame loop driving the current animation. */
	private loop?: FrameLoop

	/** The identity of the only interactive handle allowed to update the camera. */
	private token?: symbol

	/** Includes direct manipulation. */
	get running(): boolean {
		return !!this.target || !!this.token
	}

	/** Invalidate old interactive handles and stop playback. */
	cancel() {
		this.loop?.cancel()
		this.loop = this.token = this.target = undefined
	}

	/** A superseded handle can neither move nor end its successor. */
	interactive(initial: Matrix, apply: (matrix: Matrix) => void, done: () => void): InteractiveTransform {
		let token = this.token = Symbol()
		return {
			update: (transform: Matrix) => {
				if (this.token === token) {
					apply(initial.preMultiply(transform))
				}
			},
			end: () => {
				if (this.token === token) {
					this.token = undefined
					done()
				}
			},
		}
	}

	/** Use the exact final matrix, even when easing overshoots. */
	play(
		start: Matrix,
		end: Matrix,
		duration: number,
		delay: number,
		easing: PerFrameTransitionEasingName,
		apply: (matrix: Matrix) => void,
		finish: () => void
	) {
		this.target = end
		let ease = getEasingFunction(easing)

		this.loop = new FrameLoop(time => {
			if (time >= delay + duration) {
				finish()
			}
			else if (time >= delay) {
				let progress = ease((time - delay) / duration)
				apply(ViewerAnimation.interpolate(start, end, NumberUtils.clamp(progress, 0, 1)))
			}
		})

		this.loop.start()
	}
}
