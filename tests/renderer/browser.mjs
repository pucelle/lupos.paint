import {compareGeometry} from './compare-geometry.mjs'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'


/** Only serve compiled modules and the browser fixture over loopback. */
const ROOTS = {
	paint: 'out',
	ff: 'node_modules/ff-kit/out',
	lupos: 'node_modules/lupos/web/out',
	test: 'tests/renderer',
}


/** A local browser avoids an extra test dependency and a browser download. */
const BROWSER = process.env.CHROME_PATH || [
	'C:/Program Files/Google/Chrome/Application/chrome.exe',
	'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
	'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
	'/usr/bin/chromium',
	'/usr/bin/google-chrome',
].find(existsSync)


/** Run the geometry workload in isolation for repeated phase comparisons. */
const COMPARE = process.argv.includes('--compare')
const REFERENCE = COMPARE && process.argv[process.argv.indexOf('--compare') + 1]
const SNAPSHOT = REFERENCE && !REFERENCE.startsWith('--') ? REFERENCE : null
const PRODUCTION = process.argv.includes('--production')
const GEOMETRY = COMPARE || process.argv.includes('--geometry')
const BENCHMARK = process.argv.includes('--benchmark')


/** Import the public package in Chromium and report errors including module load failures. */
const PAGE = `<!doctype html>
<meta charset="utf-8">
<script type="importmap">
{"imports": {"lupos.paint":"/paint/index.js", "lupos":"/lupos/index.js", "ff-kit":"/ff/index.js"}}
</script>
<body>
<script type="module">
	try {
		if (${GEOMETRY}) {
			await import('/test/benchmark-geometry.mjs')
		}
		else {
			await import('/test/svg.mjs')
			await import('/test/canvas.mjs')
			await import('/test/interaction.mjs')
			await import('/test/stroke-hit.mjs')
			await import('/test/primitive-hit.mjs')
			await import('/test/controls.mjs')
			await import('/test/control-operations.mjs')
			${BENCHMARK ? "await import('/test/benchmark.mjs')" : ''}
		}
		await fetch('/result', {method: 'POST', body: 'passed'})
	}
	catch (error) {
		await fetch('/result', {method: 'POST', body: error.stack || String(error)})
	}
</script>`


/** Separate module registries keep the two dependency trackers independent. */
const PAIR = `<!doctype html>
<body>
<script type="module">
	try {
		for (let id of ['baseline', 'candidate']) {
			let frame = document.createElement('iframe')
			frame.src = '/' + id
			let loaded = new Promise(resolve => frame.onload = resolve)
			document.body.append(frame)
			await loaded
			window[id] = await frame.contentWindow.workload
		}
		await fetch('/compare', {method: 'POST'})
	}
	catch (error) {
		await fetch('/result', {method: 'POST', body: error.stack || String(error)})
	}
</script>`


/** Isolate each run from the user's browser profile. */
async function run() {
	if (!BROWSER) {
		throw new Error('Set CHROME_PATH to a Chromium-based browser executable.')
	}

	let modules = GEOMETRY ? await freezeModules() : null
	let result = Promise.withResolvers()
	let server = createServer(async (request, response) => {
		let url = request.url
		if (GEOMETRY) {
			response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
			response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
		}

		if (url === '/') {
			response.writeHead(200, {'Content-Type': 'text/html'}).end(COMPARE ? PAIR : PAGE)
		}
		else if (COMPARE && (url === '/baseline' || url === '/candidate')) {
			let prefix = url === '/baseline' && SNAPSHOT ? '/previous' : ''
			let page = PAGE.split('<body>')[0].replaceAll(':"/', ':"' + prefix + '/')
			page += '<body><script>window.workload = import("/test/geometry-workload.mjs")</script>'
			response.writeHead(200, {'Content-Type': 'text/html'}).end(page)
		}
		else if (COMPARE && url === '/compare' && request.method === 'POST'
			&& request.headers.origin === 'http://' + request.headers.host) {
			response.end()
			try {
				let session = await attach(browser, request.headers.origin + '/')
				await compareGeometry(session.send)
				await session.close()
				result.resolve()
			}
			catch (error) {
				result.reject(error)
			}
		}
		else if ((url === '/drag' || url === '/drag-inside' || url === '/press' || url === '/touch-pan' || url === '/touch-hold' || url === '/touch-pinch') && request.method === 'POST'
			&& request.headers.origin === 'http://' + request.headers.host) {
			try {
				await dragPointer(browser, request.headers.origin + '/', url === '/press' ? 30 : url === '/drag-inside' ? 50 : 320, url)
				response.end()
			}
			catch (error) {
				result.reject(error)
				response.end()
			}
		}
		else if ((url === '/result' || url === '/metrics' && (GEOMETRY || BENCHMARK))
			&& request.method === 'POST' && request.headers.origin === 'http://' + request.headers.host) {
			let value = ''
			for await (let chunk of request) {
				value += chunk
			}
			response.end()
			if (url === '/metrics') {
				console.table(JSON.parse(value))
				if (GEOMETRY) {
					console.log('Geometry results ' + value)
				}
			}
			else if (value === 'passed') {
				result.resolve()
			}
			else {
				result.reject(new Error(value))
			}
		}
		else {
			await serve(url, response, modules)
		}
	})

	let profile = await mkdtemp(join(tmpdir(), 'lupos-paint-test-'))
	let browser
	let timer
	try {
		await new Promise((resolve, reject) => {
			server.once('error', reject)
			server.listen(0, '127.0.0.1', resolve)
		})

		browser = spawn(BROWSER, [
			'--headless',
			'--remote-debugging-pipe',
			'--disable-gpu',
			'--disable-background-networking',
			'--no-first-run',
			'--no-default-browser-check',
			'--user-data-dir=' + profile,
			'http://127.0.0.1:' + server.address().port,
		], {windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe']})
		browser.once('error', result.reject)
		browser.once('exit', code => result.reject(new Error('Browser exited early with code ' + code)))
		timer = setTimeout(() => result.reject(new Error('SVG browser test timed out')), GEOMETRY || BENCHMARK ? 600000 : 30000)
		await result.promise
		console.log(GEOMETRY ? 'Geometry benchmark passed.' : 'Chromium SVG and Canvas integration and pixel checks passed.')
	}
	finally {
		clearTimeout(timer)
		browser?.kill()
		server.close()
		server.closeAllConnections()
		await rm(profile, {recursive: true, force: true, maxRetries: 8, retryDelay: 200})
	}
}


/** Open one CDP session for input or timing. */
async function attach(browser, url) {
	let pending = new Map()
	let serial = 0
	let buffer = ''

	/** Read null-delimited DevTools protocol responses. */
	function read(chunk) {
		buffer += chunk
		let end
		while ((end = buffer.indexOf('\0')) >= 0) {
			let message = JSON.parse(buffer.slice(0, end))
			buffer = buffer.slice(end + 1)
			let waiter = pending.get(message.id)
			if (waiter) {
				pending.delete(message.id)
				if (message.error) {
					waiter.reject(new Error(message.error.message))
				}
				else {
					waiter.resolve(message.result)
				}
			}
		}
	}

	/** Match each response to its command, ignoring protocol notifications. */
	function command(method, params, sessionId) {
		let id = ++serial
		let waiter = Promise.withResolvers()
		pending.set(id, waiter)
		browser.stdio[3].write(JSON.stringify({id, method, params, sessionId}) + '\0')
		return waiter.promise
	}

	browser.stdio[4].setEncoding('utf8').on('data', read)
	let {targetInfos} = await command('Target.getTargets')
	let target = targetInfos.find(item => item.url === url)
	let {sessionId} = await command('Target.attachToTarget', {targetId: target.targetId, flatten: true})
	return {
		send: (method, params) => command(method, params, sessionId),
		async close() {
			await command('Target.detachFromTarget', {sessionId})
			browser.stdio[4].off('data', read)
		},
	}
}


/** Send trusted pointer input to this isolated headless fixture through Chromium's private pipe. */
async function dragPointer(browser, url, endX, action) {
	let {send: command, close} = await attach(browser, url)
	if (action.startsWith('/touch-')) {
		let send = (type, ...xs) => command('Input.dispatchTouchEvent', {
			type, touchPoints: xs.map((x, id) => ({x, y: 30, id})),
		})
		await send('touchStart', 30)
		if (action === '/touch-hold') {
			await new Promise(resolve => setTimeout(resolve, 650))
		}
		if (action === '/touch-pinch') {
			await send('touchStart', 30, 75)
			await send('touchMove', 30, 105)
			await send('touchMove', 30, 120)
		}
		else {
			await send('touchMove', 52)
			await send('touchMove', 70)
		}
		await send('touchEnd')
	}

	for (let y of action.startsWith('/touch-') ? [] : endX === 320 ? [30, 160] : [30]) {
		for (let [type, x, buttons] of [
			['mouseMoved', 30, 0],
			['mousePressed', 30, 1],
			['mouseMoved', endX, 1],
			['mouseReleased', endX, 0],
		]) {
			await command('Input.dispatchMouseEvent', {type, x, y, buttons, button: 'left', clickCount: 1})
		}
	}
	await close()
}


/** Snapshot both module graphs before opening Chromium so a rebuild cannot change a batch. */
async function freezeModules() {
	let modules = new Map()
	let root = fileURLToPath(new URL('../../', import.meta.url))
	for (let [name, path] of Object.entries(ROOTS)) {
		await collect(join(root, path), '/' + name + '/')
		if (SNAPSHOT && name !== 'test') {
			let previous = join(SNAPSHOT, name)
			await collect(name === 'ff' && !existsSync(previous) ? join(root, path) : previous, '/previous/' + name + '/')
		}
	}

	/** Mirror only compiled browser modules. The diagnostic flag changes in memory. */
	async function collect(folder, prefix) {
		let files = await readdir(folder, {recursive: true})
		for (let file of files) {
			let key = prefix + file.replaceAll('\\', '/')
			if (!/\.m?js$/.test(key) || key.includes('/paint/tests/')) {
				continue
			}

			let code = await readFile(join(folder, file), 'utf8')
			if (PRODUCTION && key.endsWith('/lupos/utils/dev.js')) {
				code = code.replace('IN_DEV = true', 'IN_DEV = false')
				if (!code.includes('IN_DEV = false')) {
					throw new Error('Unknown Lupos diagnostics flag')
				}
			}
			modules.set(key, code)
		}
	}

	console.log('Geometry diagnostics', PRODUCTION ? 'off' : 'on')
	return modules
}


/** Reject requests outside the module roots, including encoded paths and parent segments. */
async function serve(url, response, modules) {
	if (modules) {
		let code = modules.get(url)
		if (code !== undefined) {
			response.writeHead(200, {'Content-Type': 'text/javascript'}).end(code)
			return
		}
		response.writeHead(404).end()
		return
	}
	let match = /^\/(paint|ff|lupos|test)\/([\w./-]+\.m?js)$/.exec(url)
	if (match && !match[2].includes('..')) {
		let root = fileURLToPath(new URL('../../', import.meta.url))
		try {
			let folder = join(root, ROOTS[match[1]])
			let code = await readFile(join(folder, match[2]))
			response.writeHead(200, {'Content-Type': 'text/javascript'}).end(code)
			return
		}
		catch {
			console.error('Missing browser module', url)
		}
	}
	response.writeHead(404).end()
}


await run()
