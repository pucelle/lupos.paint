import {defineConfig} from 'vitest/config'


// Component tests use the compiler's actual dependency tracking and lifecycle hooks.
export default defineConfig({
	test: {
		include: ['tests/geometry/**/*.test.ts', 'out/tests/**/*.test.js'],
	},
})
