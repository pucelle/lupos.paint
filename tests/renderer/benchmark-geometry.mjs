import {CanvasRenderer, SVGRenderer} from 'lupos.paint'
import {benchmark, countWork} from './geometry-workload.mjs'


/** Compare sparse, dense and structural workloads independently of the drawing backend. */
let counts = [100, 1000, 5000, 10000]
let results = []
for (let count of counts) {
	results.push(...await benchmark(count))
}

let options = {width: 120, height: 60, pixelRatio: 1}
for (let Type of [CanvasRenderer, SVGRenderer]) {
	results.push(...await benchmark(1000, new Type(undefined, options)))
}

let work = await countWork(counts)
for (let [index, row] of work.entries()) {
	Object.assign(results[index], row)
}
await fetch('/metrics', {method: 'POST', body: JSON.stringify(results)})
