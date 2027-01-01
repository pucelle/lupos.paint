import {PerFrameTransition, PerFrameTransitionOptions, TransitionResult as SharedResult, TransitionPropertiesGetter} from 'lupos'
import type {PaintElement} from '../core/nodes/element'
import type {PaintSceneTransitions} from '../core/scene-transitions'
import {TRANSITIONS} from './removal'
import type {TransitionFrame} from './transition-state'


/** A custom effect may return a visual contribution or perform its own frame work. */
export interface TransitionProperties extends PerFrameTransitionOptions {

	/** Progress is eased, increasing on entry and decreasing on leave. */
	perFrame(progress: number): TransitionFrame | void

	/** Release resources once on interruption or completion. */
	cleanup?(): void
}


/** Prepared by the same result factory as DOM transitions. */
export type TransitionResult<E extends PaintElement = PaintElement, O = any> = SharedResult<E, O, TransitionProperties>
export const TransitionResult = SharedResult<PaintElement, any, TransitionProperties>


/** Effects in an array run concurrently and keep independent delays. */
export type TransitionInput<E extends PaintElement> = TransitionResult<E> | readonly TransitionResult<E>[]


/** The properties returned by an effect before playback. */
type Preparation = ReturnType<TransitionResult['getter']>


/** Represents one effect and its contribution key. */
interface Effect {

	/** The original position, including effects that returned `null`. */
	index: number

	/** The definition used to match a reversing effect. */
	result: TransitionResult<any>

	/** The prepared frame and cleanup callbacks. */
	props: TransitionProperties

	/** The clock for this effect's delay and duration. */
	timer: PerFrameTransition<number>
}


/** Identity guards all asynchronous preparation and reentrant events. */
interface Run {
	phase: 'enter' | 'leave'
	results: readonly TransitionResult<any>[]
	clock: PaintSceneTransitions
	completion: PromiseWithResolvers<boolean>
	elapsed: number
	finish: boolean
	started: boolean
}


/** Play effects on a retained paint element using its current scene's clock. */
export class Transition<E extends PaintElement = PaintElement> {

	/** Capture options at the call site and resolve geometry at playback time. */
	static define<T extends PaintElement, O extends PerFrameTransitionOptions = PerFrameTransitionOptions>(
		getter: TransitionPropertiesGetter<T, O, TransitionProperties>
	): (options?: O) => TransitionResult<T, O> {
		return SharedResult.define(getter)
	}

	/** Target of this controller. */
	readonly el: E

	/** Pending or playing phase. */
	private run?: Run

	/** Preserve the current frame until a reversing effect takes over. */
	private effects: Effect[] = []

	/** Template exits keep their final state until physical detach. */
	private retainLeave: boolean

	constructor(el: E, retainLeave = false) {
		this.el = el
		this.retainLeave = retainLeave
	}

	/** Includes delay and layout preparation. */
	get running(): boolean {
		return !!this.run
	}

	/** Animate towards the current authored appearance. */
	enter(result: TransitionInput<E>): Promise<boolean> {
		return this.play('enter', result)
	}

	/** Animate out without removing the target. */
	leave(result: TransitionInput<E>): Promise<boolean> {
		return this.play('leave', result)
	}

	/** Replace a phase without exposing the unanimated element between frames. */
	private play(phase: Run['phase'], result: TransitionInput<E>): Promise<boolean> {
		let clock = this.el.scene?.transitions
		if (!clock?.enabled || this.el.$detaching || this.el.scene?.disposed) {
			this.cancel()
			return Promise.resolve(false)
		}
		if (this.run?.phase === phase) {
			return this.run.completion.promise
		}

		if (this.run) {
			this.stop(this.run, false, true)
		}
		else {
			TRANSITIONS.add(this.el, this)
		}

		let completion = Promise.withResolvers<boolean>()
		this.run = {
			phase,
			clock,
			completion,
			results: Array.isArray(result) ? result : [result],
			elapsed: 0,
			finish: false,
			started: false,
		}

		clock.$schedule(this)
		return completion.promise
	}

	/** @internal Resolve geometry only once the first layout has settled. */
	$prepare() {
		let run = this.run
		if (!run) {
			return
		}

		let prepared: Preparation[] = []
		let pending = false

		try {
			for (let result of run.results) {
				let value = result.getter(this.el, result.options, run.phase)
				prepared.push(value)
				pending ||= value instanceof Promise
			}

			if (pending) {

				// Do not expose a full-opacity frame while awaiting asynchronous enter properties.
				if (run.phase === 'enter' && !this.effects.length && this.run === run) {
					this.el.$setTransitionFrame(run, {opacity: 0})
				}

				Promise.all(prepared)
					.then(
						props => this.start(run, props),
						error => this.fail(run, error, prepared)
					)
					.catch(error => this.fail(run, error))
			}
			else {
				this.start(run, prepared as (TransitionProperties | null)[])
			}
		}
		catch (error) {

			// Once all getters return, playback owns the cleanup callbacks.
			this.fail(run, error, prepared.length < run.results.length ? prepared : undefined)
		}
	}

	/** Start at the previous eased value on reversal, shortening the remaining time. */
	private start(run: Run, properties: (TransitionProperties | null)[]) {
		if (this.run !== run) {
			for (let props of properties) {
				props?.cleanup?.()
			}
			return
		}

		this.el.$setTransitionFrame(run, null)
		let old = this.effects
		let cursor = 0
		this.effects = []
		let end = run.phase === 'enter' ? 1 : 0

		for (let index = 0; index < properties.length; index++) {
			let props = properties[index]
			let previous = old[cursor]?.index === index ? old[cursor++] : undefined
			if (!props) {
				continue
			}

			let result = run.results[index]
			let reverse = previous?.timer.running && previous.result.getter === result.getter
				? previous.timer
				: null

			let from = reverse?.currentValue ?? 1 - end
			let duration = props.duration ?? PerFrameTransition.DefaultOptions.duration
			let timer = new PerFrameTransition<number>({
				duration: duration * Math.min(1, Math.abs(end - from)),
				delay: reverse ? 0 : props.delay ?? 0,
				easing: props.easing ?? PerFrameTransition.DefaultOptions.easing,
			}, true)

			let effect = {index, timer, props, result}
			this.effects.push(effect)
			timer.playBetween(from, end, value => this.apply(run, effect, value))
		}

		this.clear(old)

		if (!this.effects.length) {
			this.stop(run, false)
			return
		}

		run.started = true
		this.el.fire(`transition-${run.phase}-started`)

		if (this.run !== run) {
			return
		}

		for (let effect of this.effects) {
			effect.timer.advance(0)
			if (!effect.timer.playing && effect.timer.running) {
				this.apply(run, effect, effect.timer.startValue!)
			}
		}

		if (run.finish) {
			this.finish()
		}
		else if (this.run === run && this.effects.some(effect => effect.timer.running)) {
			run.clock.$start(this)
		}
		else {
			this.stop(run, true)
		}
	}

	/** Each effect owns its frame independently of other controllers. */
	private apply(run: Run, effect: Effect, value: number) {
		let frame = effect.props.perFrame(value)
		if (this.run === run) {
			this.el.$setTransitionFrame(effect, frame || null)
		}
	}

	/** @internal Advance the active interval or seek to the final state. */
	$advance(delta: number) {
		let run = this.run
		if (!run?.started) {
			return
		}

		try {
			run.elapsed += delta
			for (let effect of this.effects) {
				if (run.finish) {
					effect.timer.finish()
				}
				else {
					effect.timer.advance(run.elapsed)
				}
			}

			if (!this.effects.some(effect => effect.timer.running)) {
				this.stop(run, true)
			}
		}
		catch (error) {
			this.fail(run, error)
		}
	}

	/** Restore authored state and report failures via the normal scene boundary. */
	private fail(run: Run, error: unknown, prepared?: Preparation[]) {

		// Release successful siblings independently, including those still loading.
		if (prepared) {
			for (let value of prepared) {
				Promise.resolve(value)
					.then(props => props?.cleanup?.(), () => {})
					.catch(reason => this.el.scene?.$updater.componentFailed(reason))
			}
		}

		if (this.run !== run) {
			return
		}

		this.stop(run, false)

		if (this.el.scene?.transitions === run.clock) {
			this.el.scene.$updater.componentFailed(error)
		}
	}

	/** Finish exactly once even when listeners schedule another phase. */
	private stop(run: Run, finished: boolean, reversing = false) {
		if (this.run !== run) {
			return
		}

		this.run = undefined
		run.clock.$delete(this)
		this.el.$setTransitionFrame(run, null)
		run.completion.resolve(finished)
		
		if (finished && this.retainLeave && run.phase === 'leave') {
			for (let effect of this.effects) {
				this.cleanup(effect)
			}
		}
		else if (!reversing) {
			this.release()
		}

		if (finished) {
			this.el.fire(`transition-${run.phase}-ended`)
		}
	}

	/** Releases the controller on cancellation or when the last frame is no longer needed. */
	private release() {
		TRANSITIONS.delete(this.el, this)

		// Cleanup can start another phase. Give it a fresh list before invoking callbacks.
		let effects = this.effects
		this.effects = []
		this.clear(effects)
	}

	/** Clears the contributions of a completed or superseded phase. */
	private clear(effects: Effect[]) {
		for (let effect of effects) {
			effect.timer.cancel()
			this.el.$setTransitionFrame(effect, null)
			this.cleanup(effect)
		}
	}

	/** Cleanup is independent of how long a departing subtree retains its last frame. */
	private cleanup(effect: Effect) {
		let cleanup = effect.props.cleanup
		if (cleanup) {
			effect.props = {...effect.props, cleanup: undefined}
			try {
				cleanup()
			}
			catch (error) {
				this.el.scene?.$updater.componentFailed(error)
			}
		}
	}

	/** Immediately seek through any remaining delay. */
	finish() {
		if (this.run) {
			this.run.finish = true
			this.$advance(0)
		}
	}

	/** Interrupt without synthesizing a successful end event. */
	cancel() {
		if (this.run) {
			this.stop(this.run, false)
		}
		else if (this.effects.length) {
			this.release()
		}
	}

	/** Resolve false on interruption. */
	untilEnd(): Promise<boolean> {
		return this.run?.completion.promise ?? Promise.resolve(true)
	}
}
