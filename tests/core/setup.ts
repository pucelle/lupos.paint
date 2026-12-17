import {afterAll, beforeAll, vi} from 'vitest'


// Exercise the real Lupos queue with a frame clock in the Node test environment.
beforeAll(() => {
	vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
		return setTimeout(() => callback(performance.now()), 0)
	})
})

afterAll(() => {
	vi.unstubAllGlobals()
})
