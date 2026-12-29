/** Paired runs share the renderer thread, with independent module graphs. */
export async function compareGeometry(send) {
	await send('Performance.enable', {timeDomain: 'threadTicks'})

	/** Execute the same fixture inside either isolated frame. */
	async function evaluate(expression) {
		let {result, exceptionDetails} = await send('Runtime.evaluate', {
			expression,
			awaitPromise: true,
			returnByValue: true,
		})
		if (exceptionDetails) {
			throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
		}
		return result.value
	}

	/** Thread CPU includes protocol overhead once per batch. */
	async function threadTime() {
		let {metrics} = await send('Performance.getMetrics')
		return metrics.find(metric => metric.name === 'ThreadTime').value * 1000
	}

	let quick = process.argv.includes('--quick')
	let extended = process.argv.includes('--extended')
	let rows = []
	let ids = ['baseline', 'candidate']
	let cases = [[1000, 0], [1000, 12], [5000, 0]]
	if (extended) {
		let variants = [
			'static', 'reads', 'combined', 'bezier',
			'one', 'independent', 'affine', 'shared', 'curve',
			'prepared', 'translation', 'endpoints', 'reverse', 'shuffled',
		]
		for (let variant of variants) {
			cases.push([1000, 0, variant])
		}
	}

	let views = extended || process.argv.includes('--views')
	if (views) {
		cases.push([1000, 0, 'canvas'], [1000, 0, 'svg'], [1000, 0, 'canvasGrid'], [1000, 0, 'svgGrid'])
	}

	for (let [count, depth, variant = 'plain'] of cases) {
		for (let id of ids) {
			await evaluate(`${id}.createWorkload(${count}, null, ${depth}, '${variant}').then(w => {window.${id}Scene = w})`)
		}

		let operations = variant.startsWith('canvas') || variant.startsWith('svg') ? ['pair', 'dense']
			: variant !== 'plain' ? ['dense']
			: depth || quick ? ['pair', 'dense']
			: ['pair', 'scattered', 'dense', 'reorder']

		for (let operation of operations) {
			let size = operation === 'dense' ? count === 1000 ? 8 : 3 : operation === 'reorder' ? 6 : 64
			if (variant !== 'plain' && operation === 'pair') {
				size = quick ? 4 : 12
			}
			let rounds = quick ? 4 : 6
			if (quick && operation === 'dense') {
				size = count === 1000 ? 5 : 2
			}
			let batches = []

			/** Alternate the leading side to balance warm-up and machine load. */
			for (let round = -1; round < rounds; round++) {
				let pair = {}
				for (let id of round % 2 ? ids.toReversed() : ids) {
					let start = await threadTime()
					let samples = await evaluate(`${id}Scene.run('${operation}', ${round < 0 ? size * 2 : size})`)
					let cpu = (await threadTime() - start) / samples.length
					pair[id] = {samples, cpu}
				}
				if (round >= 0) {
					batches.push(pair)
				}
			}

			let ratios = batches.map(pair => median(pair.candidate.samples) / median(pair.baseline.samples))
			let row = {count, depth, variant, operation, pairedPercent: roundMs((median(ratios) - 1) * 100)}
			for (let id of ids) {
				let values = batches.flatMap(pair => pair[id].samples).sort((a, b) => a - b)
				row[id] = roundMs(median(values))
				row[id + 'P95'] = roundMs(values[Math.ceil(values.length * 0.95) - 1])
				row[id + 'CPU'] = roundMs(median(batches.map(pair => pair[id].cpu)))
			}
			rows.push(row)
		}

		for (let id of ids) {
			await evaluate(id + 'Scene.dispose()')
		}
	}

	console.table(rows)
	console.log('Paired results ' + JSON.stringify(rows))
	// Sampling and method wrappers can affect subsequent JIT decisions.
	if (process.argv.includes('--profile')) {
		for (let count of [1000, 5000]) {
			for (let id of ids) {
				await evaluate(`${id}.createWorkload(${count}).then(w => {window.${id}Scene = w})`)
				await evaluate(`${id}Scene.run('dense', 6)`)
				await profileScene(send, evaluate, id, count)
				await evaluate(id + 'Scene.dispose()')
			}
		}
	}

	for (let id of ids) {
		console.log(id + ' work ' + JSON.stringify(await evaluate(id + '.countWork([1000], ' + views + ')')))
	}
}


/** Collect sampled allocations independently from elapsed time, including short-lived objects. */
async function profileScene(send, evaluate, id, count) {
	let size = count === 1000 ? 16 : 6
	await send('HeapProfiler.enable')
	await send('HeapProfiler.startSampling', {
		samplingInterval: 16384,
		includeObjectsCollectedByMajorGC: true,
		includeObjectsCollectedByMinorGC: true,
	})
	await evaluate(`${id}Scene.run('dense', ${size})`)
	let {profile} = await send('HeapProfiler.stopSampling')
	await send('HeapProfiler.disable')
	let bytes = profile.samples.reduce((sum, sample) => sum + sample.size, 0)
	let stages = await evaluate(`${id}.timeStages(${id}Scene, ${size})`)
	console.log('Profile results ' + JSON.stringify({id, count, bytes: Math.round(bytes / size), stages}))
}


/** Use the midpoint for even batch sizes. */
function median(samples) {
	let sorted = samples.toSorted((a, b) => a - b)
	let middle = sorted.length / 2
	return (sorted[Math.floor(middle)] + sorted[Math.ceil(middle) - 1]) / 2
}


/** Round only reported values. */
function roundMs(value) {
	return +value.toFixed(3)
}
