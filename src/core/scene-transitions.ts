import {FrameLoop} from 'lupos'
import type {Transition} from '../transitions/transition'
import type {PaintScene} from './scene'


/** A scene advances every effect once, independently of renderer count. */
export class PaintSceneTransitions {

	/** Owner of the presentation queue. */
	private scene: PaintScene

	/** Includes preparations waiting for layout or an asynchronous getter. */
	private active = new Set<Transition>()

	/** The controllers waiting for their first settled layout. */
	private preparations = new Set<Transition>()

	/** The controllers that need time updates, including delayed effects. */
	private playing = new Set<Transition>()

	/** The number of physical removals still waiting for their parts to disconnect. */
	private removals = 0

	/** Concurrent callers share one wait until both playback and removal settle. */
	private completion?: PromiseWithResolvers<void>

	/** The shared frame loop for automatic playback. */
	private loop = FrameLoop.fromDelta(delta => this.advance(delta))

	/** Whether the caller drives playback manually. */
	private external = false

	/** Whether the scene accepts new transitions. */
	private allowed = true

	constructor(scene: PaintScene) {
		this.scene = scene
	}

	/** Disabling transitions settles pending removals and restores authored values. */
	get enabled(): boolean {
		return this.allowed
	}

	set enabled(value: boolean) {
		this.allowed = value
		if (!value) {
			this.cancel()
		}
	}

	/** In manual mode only advance() changes the clock. */
	get manual(): boolean {
		return this.external
	}

	set manual(value: boolean) {
		this.external = value
		this.syncClock()
	}

	/** Whether any playback is preparing, delayed or animating. */
	get running(): boolean {
		return this.active.size > 0
	}

	/** @internal Whether playback or the resulting physical removals are still outstanding. */
	get $pending(): boolean {
		return this.running || this.removals > 0
	}

	/** Recheck at presentation in case a reversal starts another transition in the same turn. */
	private notifyIfSettled() {
		if (!this.$pending) {
			this.scene.$updater.transitionsSettled()
			this.completion?.resolve()
			this.completion = undefined
		}
	}

	/** @internal Resolve origins after arrangement, before the first presentation. */
	$schedule(transition: Transition) {
		this.active.add(transition)
		this.preparations.add(transition)
		this.scene.$updater.requestPaint()
	}

	/** @internal Prepare a snapshot so effects created in callbacks get their own pass. */
	$prepare(): boolean {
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
		this.preparations.delete(item)
		this.active.delete(item)
		this.playing.delete(item)
		this.syncClock()
		this.notifyIfSettled()
	}

	/** Stop requesting frames as soon as the last effect ends. */
	private syncClock() {
		if (this.external || !this.playing.size) {
			this.loop.cancel()
		}
		else if (!this.loop.running) {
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
		this.removals++

		let settled = () => {
			this.removals--
			this.notifyIfSettled()
		}

		promise.then(settled, error => {
			this.completion?.reject(error)
			this.completion = undefined
			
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

			this.completion ??= Promise.withResolvers<void>()
			await this.completion.promise
		} while (!this.scene.disposed)
	}
}
