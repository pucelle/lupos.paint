import {FrameLoop} from 'lupos'
import type {Transition} from '../transitions/transition'
import type {PaintElement} from './nodes/element'
import type {PaintScene} from './scene'


/** A scene advances every effect once, independently of renderer count. */
export class PaintSceneTransitions {

	/** Owner of the presentation queue. */
	private scene: PaintScene

	/** Includes preparations waiting for layout or an asynchronous getter. */
	private active = new Set<Transition>()
	private preparations = new Set<Transition>()
	private playing = new Set<Transition>()

	/** Index only active targets so removing many nodes does not scan all running effects. */
	private targets = new WeakMap<PaintElement, Set<Transition>>()

	/** Removal promises include physical detach and final binding release. */
	private removals = new Set<Promise<void>>()

	/** Clock state for automatic and externally driven playback. */
	private loop = new FrameLoop(elapsed => {
		let delta = elapsed - this.previous
		this.previous = elapsed
		if (delta > 0) {
			this.advance(delta)
		}
	})
	private previous = 0
	private external = false
	private allowed = true

	constructor(scene: PaintScene) {
		this.scene = scene
	}

	/** Disabling transitions settles pending removals and restores authored values. */
	get enabled() {
		return this.allowed
	}

	set enabled(value: boolean) {
		this.allowed = value
		if (!value) {
			this.cancel()
		}
	}

	/** In manual mode only advance() changes the clock. */
	get manual() {
		return this.external
	}

	set manual(value: boolean) {
		this.external = value
		this.syncClock()
	}

	/** Whether any playback is preparing, delayed or animating. */
	get running() {
		return this.active.size > 0
	}

	/** @internal Whether playback or the resulting physical removals are still outstanding. */
	get $pending() {
		return this.running || this.removals.size > 0
	}

	/** Recheck at presentation in case a reversal starts another transition in the same turn. */
	private notifyIfSettled() {
		if (!this.$pending) {
			this.scene.$updater.transitionsSettled()
		}
	}

	/** @internal Resolve origins after arrangement, before the first presentation. */
	$schedule(transition: Transition) {
		let targets = this.targets.get(transition.el)
		if (!targets) {
			this.targets.set(transition.el, targets = new Set())
		}
		targets.add(transition)

		this.active.add(transition)
		this.preparations.add(transition)
		this.scene.$updater.requestPaint()
	}

	/** @internal Prepare a snapshot so effects created in callbacks get their own pass. */
	$prepare() {
		if (!this.preparations.size) {
			return false
		}

		for (let item of [...this.preparations]) {
			if (this.preparations.delete(item)) {
				item.$prepare()
			}
		}
		return true
	}

	/** @internal Start the shared clock only when there is work to advance. */
	$start(item: Transition) {
		this.playing.add(item)
		this.syncClock()
	}

	/** @internal Release an interrupted or completed run. */
	$delete(item: Transition) {
		this.targets.get(item.el)?.delete(item)
		this.preparations.delete(item)
		this.active.delete(item)
		this.playing.delete(item)
		this.syncClock()
		this.notifyIfSettled()
	}

	/** @internal Imperative transitions have no binding to perform cancellation. */
	$detach(element: PaintElement) {
		let targets = this.targets.get(element)
		if (targets) {
			for (let item of targets) {
				item.cancel()
			}
			this.targets.delete(element)
		}
	}

	/** Stop requesting frames as soon as the last effect ends. */
	private syncClock() {
		if (this.external || !this.playing.size) {
			this.loop.cancel()
		}
		else if (!this.loop.running) {
			this.previous = 0
			this.loop.start()
		}
	}

	/** Advance by an incremental duration in milliseconds. */
	advance(delta: number) {
		if (delta < 0 || !Number.isFinite(delta)) {
			throw new RangeError('Expected a finite, nonnegative duration.')
		}

		for (let item of [...this.playing]) {
			item.$advance(delta)
		}
	}

	/** Terminate active effects, including delayed effects. */
	cancel() {
		for (let item of [...this.active]) {
			item.cancel()
		}
	}

	/** Seek all current effects to their final frames. */
	finish() {
		for (let item of [...this.active]) {
			item.finish()
		}
	}

	/** @internal Include deferred detach in the completion boundary. */
	$waitForRemoval(promise: Promise<void>) {
		this.removals.add(promise)
		let settled = () => {
			this.removals.delete(promise)
			this.notifyIfSettled()
		}

		promise.then(settled, error => {
			settled()
			this.scene.$updater.componentFailed(error)
		})
	}

	/** Wait through queued component work, animations, removals and the final presentation. */
	async untilEnd() {
		do {
			await this.scene.untilRendered()
			if (!this.$pending) {
				return
			}

			await Promise.all([...Array.from(this.active, item => item.untilEnd()), ...this.removals])
		} while (!this.scene.disposed)
	}
}
