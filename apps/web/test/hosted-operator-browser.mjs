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
const staged = { investigationId: 'synthetic-read-case', question: 'Read the retained fixture exactly once.', requiresTicket: true }
const readTicket = 's'.repeat(32)
let session = { signedIn: false, preview: false, hostedSignIn: true }
let returnPath
let loseLogoutResponse = true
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
    if (/quicksight-embedding(?:-js)?-sdk/.test(url.pathname)) return route.fulfill({ contentType: 'application/javascript', body: `
      export async function createEmbeddingContext() { return { async embedQuickChat(_frame, content) {
        window.fixtureAgent = content.agentOptions.fixedAgentId;
        window.fixtureReady = () => content.onMessage({ eventName: 'CONTENT_LOADED' });
        return { async sendPrompt(prompt) { window.fixtureSent = prompt; return { success: true }; } };
      } }; }
      export default { createEmbeddingContext };
    ` })
    if (url.pathname !== '/workspace/api/experience') return route.continue()
    if (request.method() === 'GET') return route.fulfill({ json: session })
    const body = request.postDataBuffer()
    assert.equal(request.headers()['x-amz-content-sha256'], createHash('sha256').update(body).digest('hex'))
    assert.equal(request.headers()['origin'], workspace.origin)
    const input = JSON.parse(body)
    const { action, learningScope } = input
    posts.push(action)
    if (action === 'begin-hosted-sign-in') {
      returnPath = input.returnPath
      return route.fulfill({ json: { authorizationUrl: new URL('auth/callback?fixture=1', workspace).href } })
    }
    if (action === 'finish-hosted-sign-in') {
      session = { signedIn: true, preview: false, displayName: 'Fixture Operator', learningScope: randomUUID(), investigations: [], quickAvailable: true,
        workspace: { fleet: [], stagedPrompt: staged, investigation: { source: 'retained_live_bma', observedAt: '2026-01-01T00:00:00.000Z',
          view: { investigationId: staged.investigationId, status: 'blocked', evidence: [] } } } }
      return route.fulfill({ json: { ...session, returnPath } })
    }
    if (action === 'embed') return route.fulfill({ json: { url: new URL('fixture-embed', workspace).href,
      fixedAgentId: 'fixture-agent', learningScope: session.learningScope } })
    if (action === 'check-scope') return route.fulfill({ json: { matches: session.signedIn && session.learningScope === learningScope } })
    if (action === 'prompt') return route.fulfill({ json: { ...staged, readTicket, learningScope: session.learningScope } })
    assert.equal(action, 'sign-out')
    session = { signedIn: false, preview: false, hostedSignIn: true }
    if (loseLogoutResponse) { loseLogoutResponse = false; return route.abort() }
    return route.fulfill({ json: { ...session, logoutUrl: new URL('signed-out', workspace).href } })
  })

  const first = await context.newPage()
  first.on('pageerror', error => browserErrors.push(error.message))
  first.on('console', message => {
    if (message.type() === 'error' && message.text().includes('Content Security Policy')) browserErrors.push(message.text())
  })
  const settings = new URL('settings', workspace).href
  const loaded = await first.goto(settings)
  if (fixture) assert.match(loaded.headers()['content-security-policy'], /script-src 'nonce-[^']+' 'strict-dynamic'/)
  await view(first, 'Sign in with your organization').click()
  await heading(first, 'Settings').waitFor()
  assert.equal(first.url(), settings)
  await view(first, 'Overview').filter({ visible: true }).click()
  await heading(first, 'Operations overview').waitFor()
  await view(first, 'What would you like to investigate?').click()
  await view(first, 'Open Quick Chat').click()
  await first.waitForFunction(() => window.fixtureAgent === 'fixture-agent', null, { timeout: 5000 }).catch(error => {
    throw new Error(`The fixed agent fixture did not mount. Actions: ${posts.join(', ')}. Browser errors: ${browserErrors.join('; ')}`, { cause: error })
  })
  const send = view(first, 'Send to Quick Chat')
  assert.equal(await send.isDisabled(), true)
  await first.evaluate(() => window.fixtureReady())
  await send.click()
  await first.getByText('Quick Chat acknowledged the prompt.').waitFor()
  assert.match(await first.evaluate(() => window.fixtureSent), new RegExp(staged.investigationId + '[\\s\\S]*' + readTicket))
  await view(first, 'Close assistant').click()
  const second = await context.newPage()
  await second.goto(workspace.href)
  await heading(second, 'Operations overview').waitFor()
  await view(second, 'Settings').click()
  await heading(second, 'Settings').waitFor()
  assert.equal(new URL(second.url()).pathname, '/workspace/settings')
  const connections = second.getByRole('link', { name: /^Connections/ }).filter({ visible: true }).first()
  assert.equal(await connections.getAttribute('href'), '/workspace/connections')
  await view(first, 'Operator account menu').filter({ visible: true }).first().click()
  await first.getByRole('dialog').getByText('Fixture Operator', { exact: true }).waitFor()
  await view(first, 'Sign out').click()
  await view(first, 'Finish signing out').waitFor()
  await heading(second, 'Operator sign-in').waitFor()
  await view(first, 'Finish signing out').click()
  await heading(first, 'Operator access').waitFor()
  assert.equal(first.url(), new URL('signed-out', workspace).href)
  await heading(second, 'Operator sign-in').waitFor()
  await first.goto(new URL('signed-out?reason=unassigned', workspace).href)
  await heading(first, 'Workspace access required').waitFor()
  await first.getByText(/Ask your RUNOPS workspace owner/).waitFor()
  assert.equal(await view(first, 'Try signing in again').count(), 0)
  await first.goto(new URL('signed-out?reason=sign-in#/workspace/settings', workspace).href)
  await view(first, 'Try signing in again').click()
  await heading(first, 'Settings').waitFor()
  assert.deepEqual(posts, ['begin-hosted-sign-in', 'finish-hosted-sign-in', 'embed', 'check-scope', 'prompt', 'check-scope',
    'sign-out', 'sign-out', 'begin-hosted-sign-in', 'finish-hosted-sign-in'])
  assert.deepEqual(external, [])
  assert.deepEqual(browserErrors, [])
  assert.equal((await first.request.get(new URL('api/quick/mcp', workspace).href)).status(), 404)
  console.log('Verified settings return, assignment name, readiness-gated fixed-agent read, unassigned guidance, sign-in retry, exact POST hashes, repeat cross-tab logout, and inactive MCP.')
} finally {
  await browser.close()
  await fixture?.close()
}

async function startBuiltWorkspace() {
  const { default: app } = await import('../dist/server/server.js')
  await verifyHostedLogout(app)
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

// Exercise the packaged POST handler, including retries carrying a revoked cookie.
async function verifyHostedLogout(app) {
  const deleted = []
  const table = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const input = JSON.parse(Buffer.concat(chunks))
    if (!request.headers['x-amz-target']?.endsWith('.DeleteItem') || input.TableName !== 'fixture-sessions') {
      response.writeHead(400).end()
      return
    }
    deleted.push(input.Key.stateKey.S)
    response.writeHead(200, { 'content-type': 'application/x-amz-json-1.0' }).end('{}')
  })
  await new Promise(resolve => table.listen(0, '127.0.0.1', resolve))
  const origin = 'https://workspace.example.test'
  const domain = 'https://fixture.auth.us-east-1.amazoncognito.com'
  const env = { RUNOPS_HOSTED_OPERATOR: '1', RUNOPS_QUICK_ALLOWED_ORIGIN: origin, RUNOPS_HOSTED_STATE_TABLE: 'fixture-sessions',
    RUNOPS_COGNITO_ISSUER: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Fixture', RUNOPS_COGNITO_DOMAIN: domain,
    RUNOPS_COGNITO_CLIENT_ID: 'fixtureclient', RUNOPS_COGNITO_PROVIDER: 'Fixture', RUNOPS_HOSTED_OPERATORS: '[]',
    AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test', AWS_REGION: 'us-east-1', AWS_EC2_METADATA_DISABLED: 'true',
    AWS_ENDPOINT_URL_DYNAMODB: 'http://127.0.0.1:' + table.address().port }
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  Object.assign(process.env, env)
  try {
    const stale = '__Host-runops_workspace=' + 'a'.repeat(64) + '; __Host-runops_login=' + 'b'.repeat(43)
    const post = (cookie, requestOrigin = origin) => app.fetch(new Request(origin + '/workspace/api/experience', {
      method: 'POST', headers: { origin: requestOrigin, cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'sign-out' }),
    }))
    assert.equal((await post(stale, 'https://other.example.test')).status, 403)
    for (const cookie of [stale, stale, '']) {
      const result = await post(cookie)
      assert.equal(result.status, 200)
      const expired = result.headers.getSetCookie()
      assert.equal(expired.length, 2)
      assert.ok(expired.some(value => value.startsWith('__Host-runops_workspace=;') && value.includes('Max-Age=0')))
      assert.ok(expired.some(value => value.startsWith('__Host-runops_login=;') && value.includes('Max-Age=0')))
      const handoff = new URL((await result.json()).logoutUrl)
      assert.equal(handoff.origin + handoff.pathname, domain + '/logout')
      assert.equal(handoff.searchParams.get('logout_uri'), origin + '/workspace/signed-out')
    }
    assert.deepEqual(deleted.map(key => key.split('#')[0]), ['session', 'login', 'session', 'login'])
    console.log('Packaged hosted logout clears both cookies and returns Cognito logout for revoked and absent sessions.')
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await new Promise(resolve => table.close(resolve))
  }
}
