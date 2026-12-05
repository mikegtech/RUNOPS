import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { chromium } from 'playwright'

const fixture = process.argv[2] ? undefined : await startBuiltWorkspace()
const workspace = new URL(process.argv[2] ?? fixture.url)
assert.equal(workspace.protocol, 'http:')
assert.equal(workspace.hostname, 'localhost')
assert.equal(workspace.pathname, '/workspace/')

const browser = await chromium.launch(process.env.SHOWCASE_CHROME_PATH ? { executablePath: process.env.SHOWCASE_CHROME_PATH } : {})
const context = await browser.newContext({ serviceWorkers: 'block' })
let session = { signedIn: false, preview: false, hostedSignIn: true }
const posts = []
const external = []
const browserErrors = []
const heading = (tab, name) => tab.getByRole('heading', { name, exact: true, level: 1 })
const view = (tab, name) => tab.getByRole('button', { name, exact: true })

try {
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== workspace.origin || !url.pathname.startsWith(workspace.pathname)) {
      external.push(url.pathname)
      return route.abort()
    }
    if (url.pathname === '/workspace/auth/callback' && url.searchParams.has('fixture')) {
      return route.fulfill({ status: 303, headers: { location: '/workspace/auth/complete' } })
    }
    if (url.pathname !== '/workspace/api/experience') return route.continue()
    if (request.method() === 'GET') return route.fulfill({ json: session })
    const body = request.postDataBuffer()
    assert.equal(request.headers()['x-amz-content-sha256'], createHash('sha256').update(body).digest('hex'))
    assert.equal(request.headers()['origin'], workspace.origin)
    const { action } = JSON.parse(body)
    posts.push(action)
    if (action === 'begin-hosted-sign-in') return route.fulfill({ json: { authorizationUrl: new URL('auth/callback?fixture=1', workspace).href } })
    if (action === 'finish-hosted-sign-in') {
      session = { signedIn: true, preview: false, learningScope: randomUUID(), investigations: [], quickAvailable: false }
      return route.fulfill({ json: session })
    }
    assert.equal(action, 'sign-out')
    session = { signedIn: false, preview: false, hostedSignIn: true }
    return route.fulfill({ json: { ...session, logoutUrl: new URL('signed-out', workspace).href } })
  })

  const first = await context.newPage()
  first.on('pageerror', error => browserErrors.push(error.message))
  first.on('console', message => {
    if (message.type() === 'error' && message.text().includes('Content Security Policy')) browserErrors.push(message.text())
  })
  const loaded = await first.goto(workspace.href)
  if (fixture) assert.match(loaded.headers()['content-security-policy'], /script-src 'nonce-[^']+' 'strict-dynamic'/)
  await view(first, 'Sign in with your organization').click()
  await heading(first, 'Operations overview').waitFor()
  assert.equal(first.url(), workspace.href)
  const second = await context.newPage()
  await second.goto(workspace.href)
  await heading(second, 'Operations overview').waitFor()
  await view(second, 'Settings').click()
  await heading(second, 'Settings').waitFor()
  assert.equal(new URL(second.url()).pathname, '/workspace/settings')
  const connections = second.getByRole('link', { name: /^Connections/ }).filter({ visible: true }).first()
  assert.equal(await connections.getAttribute('href'), '/workspace/connections')
  await view(first, 'Operator account menu').filter({ visible: true }).first().click()
  await view(first, 'Sign out').click()
  await heading(first, 'Operator access').waitFor()
  assert.equal(first.url(), new URL('signed-out', workspace).href)
  await heading(second, 'Operator sign-in').waitFor()
  assert.deepEqual(posts, ['begin-hosted-sign-in', 'finish-hosted-sign-in', 'sign-out'])
  assert.deepEqual(external, [])
  assert.deepEqual(browserErrors, [])
  assert.equal((await first.request.get(new URL('api/quick/mcp', workspace).href)).status(), 404)
  console.log('Verified prefixed navigation, exact POST hashes, hosted completion, cross-tab logout and the inactive hosted MCP route.')
} finally {
  await browser.close()
  await fixture?.close()
}

async function startBuiltWorkspace() {
  const { default: app } = await import('../dist/server/server.js')
  const assets = new URL('../dist/client/assets/', import.meta.url)
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, `http://localhost:${server.address().port}`)
      const file = /^\/workspace\/assets\/([\w.-]+\.(?:js|css))$/.exec(url.pathname)?.[1]
      if (file) {
        response.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : 'text/css')
        response.end(await readFile(new URL(file, assets)))
        return
      }
      const result = await app.fetch(new Request(url))
      response.writeHead(result.status, Object.fromEntries(result.headers))
      if (result.body) Readable.fromWeb(result.body).pipe(response)
      else response.end()
    } catch {
      response.statusCode = 500
      response.end()
    }
  })
  await new Promise(resolve => server.listen(0, 'localhost', resolve))
  return { url: `http://localhost:${server.address().port}/workspace/`, close: () => new Promise(resolve => server.close(resolve)) }
}
