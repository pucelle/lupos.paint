import {expect} from 'vitest'


/** Compare nested coordinates and matrices, including the length of each sample array. */
export function expectCloseTo(actual: unknown, expected: unknown, digits = 2) {
	if (typeof expected === 'number') {
		expect(actual).toBeCloseTo(expected, digits)
	}
	else if (Array.isArray(expected)) {
		expect(actual).toBeInstanceOf(Array)
		expect(actual).toHaveLength(expected.length)

		for (let [index, value] of expected.entries()) {
			expectCloseTo((actual as unknown[])[index], value, digits)
		}
	}
	else if (expected && typeof expected === 'object') {
		for (let [key, value] of Object.entries(expected)) {
			expectCloseTo((actual as Record<string, unknown>)[key], value, digits)
		}
	}
	else {
		expect(actual).toEqual(expected)
	}
}
