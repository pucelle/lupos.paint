import {fileURLToPath} from 'node:url'
import {defineConfig} from 'vitest/config'


// Component tests use the compiler's actual dependency tracking and lifecycle hooks.
export default defineConfig({
	resolve: {
		alias: {'lupos.paint': fileURLToPath(new URL('./out/index.js', import.meta.url))},
	},
	test: {
		include: ['tests/geometry/**/*.test.ts', 'out/tests/**/*.test.js'],
	},
})
