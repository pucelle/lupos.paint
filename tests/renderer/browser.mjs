import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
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


/** Import the public package in Chromium and report errors including module load failures. */
const PAGE = `<!doctype html>
<meta charset="utf-8">
<script type="importmap">
{"imports": {"lupos.paint":"/paint/index.js", "lupos":"/lupos/index.js", "ff-kit":"/ff/index.js"}}
</script>
<body>
<script type="module">
	try {
		await import('/test/svg.mjs')
		await import('/test/canvas.mjs')
		${process.argv.includes('--benchmark') ? "await import('/test/benchmark.mjs')" : ''}
		await fetch('/result', {method: 'POST', body: 'passed'})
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

	let result = Promise.withResolvers()
	let server = createServer(async (request, response) => {
		let url = request.url
		if (url === '/') {
			response.writeHead(200, {'Content-Type': 'text/html'}).end(PAGE)
		}
		else if ((url === '/result' || url === '/metrics' && process.argv.includes('--benchmark'))
			&& request.method === 'POST' && request.headers.origin === 'http://' + request.headers.host) {
			let value = ''
			for await (let chunk of request) {
				value += chunk
			}
			response.end()
			if (url === '/metrics') {
				console.table(JSON.parse(value))
			}
			else if (value === 'passed') {
				result.resolve()
			}
			else {
				result.reject(new Error(value))
			}
		}
		else {
			await serve(url, response)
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
			'--disable-gpu',
			'--disable-background-networking',
			'--no-first-run',
			'--no-default-browser-check',
			'--user-data-dir=' + profile,
			'http://127.0.0.1:' + server.address().port,
		], {windowsHide: true, stdio: 'ignore'})
		browser.once('error', result.reject)
		browser.once('exit', code => result.reject(new Error('Browser exited early with code ' + code)))
		timer = setTimeout(() => result.reject(new Error('SVG browser test timed out')), process.argv.includes('--benchmark') ? 120000 : 30000)
		await result.promise
		console.log('Chromium SVG and Canvas integration and pixel checks passed.')
	}
	finally {
		clearTimeout(timer)
		browser?.kill()
		server.close()
		server.closeAllConnections()
		await rm(profile, {recursive: true, force: true, maxRetries: 8, retryDelay: 200})
	}
}


/** Reject requests outside the module roots, including encoded paths and parent segments. */
async function serve(url, response) {
	let match = /^\/(paint|ff|lupos|test)\/([\w./-]+\.m?js)$/.exec(url)
	if (match && !match[2].includes('..')) {
		let root = fileURLToPath(new URL('../../', import.meta.url))
		try {
			let code = await readFile(join(root, ROOTS[match[1]], match[2]))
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
