import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { chromium } from 'playwright'
import { investigationQuestions } from '../src/investigation-questions.ts'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { approvedQuestion } from '../src/server/workspace.server.ts'
import { assignmentPrincipalKey, consumeShowcaseRead, currentAssignments, issueShowcaseTicket } from '../src/server/showcase-case.server.ts'
import { createShowcaseReadInterceptor, createShowcaseReadTarget, showcaseReadGatewayTool } from '../src/server/quick-gateway.server.ts'
import { stateKey } from '../src/server/hosted-state.server.ts'

const fixture = process.argv[2] ? undefined : await startBuiltWorkspace()
const workspace = new URL(process.argv[2] ?? fixture.url)
assert.equal(workspace.protocol, 'http:')
assert.equal(workspace.hostname, 'localhost')
assert.equal(workspace.pathname, '/workspace/')

const browser = await chromium.launch(process.env.SHOWCASE_CHROME_PATH ? { executablePath: process.env.SHOWCASE_CHROME_PATH } : {})
const context = await browser.newContext({ serviceWorkers: 'block' })
const caseA = 'synthetic-case-a'
const caseB = 'synthetic-case-b'
const assigned = new Set([caseA])
const prompts = []
const connector = { issuer: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_DrawerFixture',
  audience: 'https://connector.example.test/mcp', clientId: 'connector-fixture', scope: 'runops-investigations/invoke',
  redirectUri: 'https://quick.example.test/callback' }
const subject = randomUUID()
const now = Date.now()
const grants = { [caseA]: randomUUID(), [caseB]: randomUUID() }
const principalKey = assignmentPrincipalKey(connector.issuer, subject)
const ticketRows = new Map()
const state = {
  async put(key, value) { if (ticketRows.has(key)) return false; ticketRows.set(key, value); return true },
  async read(key) { return ticketRows.get(key) },
  async remove(key, revision, activeAt) {
    const ticket = ticketRows.get(key)
    return ticket?.revision === revision && ticket.expiresAt > activeAt && ticketRows.delete(key)
  },
}
const records = {
  async assignments(key) {
    if (key !== principalKey) return
    return JSON.stringify(Object.fromEntries([...assigned].map(id => [id, {
      grantId: grants[id], approvedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 900_000).toISOString(),
    }])))
  },
  async investigation(investigationId) {
    const observedAt = investigationId === caseA ? '2024-01-01T04:12:13.014Z' : '2024-02-02T07:22:23.024Z'
    const caseKey = 'fixture-original-case'
    const targetRef = 'fixture-target'
    const ownerSubject = 'fixture-original-owner'
    const evidenceId = 'evidence-' + investigationId
    const receiptJson = JSON.stringify({ caseKey, ownerSubject, input: { investigationId, targetRef, question: approvedQuestion },
      proof: { independentlyVerified: true, observedAt, view: { investigationId, targetRef, status: 'blocked',
        evidence: [{ evidenceId, source: 'registry', observedAt, summary: 'Recorded browser fixture evidence.' }] } } })
    return { receiptJson, recordJson: JSON.stringify({ investigationId, caseKey, targetRef, retainedOwnerSubject: ownerSubject,
      receiptSha256: createHash('sha256').update(receiptJson).digest('hex') }) }
  },
}
const jwtKeys = await generateKeyPair('RS256')
const jwk = { ...await exportJWK(jwtKeys.publicKey), kid: 'browser-fixture', alg: 'RS256', use: 'sig' }
const fetchUpstream = globalThis.fetch
globalThis.fetch = (input, options) => String(input) === connector.issuer + '/.well-known/jwks.json'
  ? Promise.resolve(Response.json({ keys: [jwk] })) : fetchUpstream(input, options)
const accessToken = await new SignJWT({ iss: connector.issuer, sub: subject, aud: connector.audience,
  token_use: 'access', scope: connector.scope, client_id: connector.clientId }).setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
  .setIssuedAt().setExpirationTime('10m').sign(jwtKeys.privateKey)
const proofKeys = generateKeyPairSync('ed25519')
const gatewayId = 'browser-fixture-gateway'
const readerEvents = []
const audit = event => readerEvents.push(event)
const interceptor = createShowcaseReadInterceptor(connector, proofKeys.privateKey, audit)
const target = createShowcaseReadTarget({ gatewayId, gatewayResource: connector.audience }, proofKeys.publicKey, audit,
  (caller, caseId, ticket) => consumeShowcaseRead(state, records, async lease => session.signedIn && lease.revision === session.learningScope,
    connector.issuer, caller, caseId, ticket))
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
        window.fixtureNativeInput = content.promptOptions.showPromptArea;
        window.fixtureReady = () => content.onMessage({ eventName: 'CONTENT_LOADED' });
        return { async sendPrompt(prompt) {
          window.fixtureSent = prompt;
          const response = await fetch('/workspace/fixture-read', { method: 'POST', body: JSON.stringify({ prompt }) });
          const result = await response.json();
          if (result.readReceipt) {
            const answer = document.createElement('p');
            answer.textContent = result.investigationId + ' · ' + result.observedAt + ' · receipt ' + result.readReceipt;
            _frame.container.append(answer);
            window.fixtureReadReceipt = result.readReceipt;
          }
          return { success: response.ok && Boolean(result.readReceipt) };
        } };
      } }; }
      export default { createEmbeddingContext };
    ` })
    if (url.pathname === '/workspace/fixture-read') {
      const prompt = request.postDataJSON().prompt
      const [investigationId, readTicket] = [...prompt.matchAll(/(?:reference: |argument: )([A-Za-z0-9_-]+)/g)].map(match => match[1])
      const args = { investigationId, readTicket }
      const interception = await interceptor({ interceptorInputVersion: '1.0', mcp: { gatewayRequest: {
        headers: { Authorization: `Bearer ${accessToken}` }, body: { id: 1, jsonrpc: '2.0', method: 'tools/call',
          params: { name: showcaseReadGatewayTool, arguments: args } },
      } } })
      const result = await target(args, { clientContext: { custom: { bedrockAgentCoreMessageVersion: '1.0',
        bedrockAgentCoreGatewayId: gatewayId, bedrockAgentCoreToolName: showcaseReadGatewayTool,
        bedrockAgentCorePropagatedHeaders: interception.mcp.transformedGatewayRequest?.headers } } })
      return route.fulfill({ json: result })
    }
    if (url.pathname !== '/workspace/api/experience') return route.continue()
    if (request.method() === 'GET') {
      const selected = url.searchParams.get('investigationId')
      const investigation = selected && assigned.has(selected) ? {
        source: 'retained_live_bma', observedAt: '2026-01-01T00:00:00.000Z',
        view: { investigationId: selected, status: 'blocked', evidence: [] },
      } : undefined
      return route.fulfill({ json: session.signedIn ? { ...session, workspace: { fleet: [], assignedInvestigationIds: [...assigned],
        investigation, guidedRead: investigation ? true : undefined } } : session })
    }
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
      session = { signedIn: true, preview: false, hosted: true, displayName: 'Fixture Operator', learningScope: randomUUID(),
        investigations: [], quickAvailable: true }
      return route.fulfill({ json: { ...session, returnPath } })
    }
    if (action === 'embed') {
      assert.ok(assigned.has(input.investigationId))
      return route.fulfill({ json: { url: new URL('fixture-embed', workspace).href,
        fixedAgentId: 'fixture-agent', learningScope: session.learningScope } })
    }
    if (action === 'check-scope') return route.fulfill({ json: { matches: session.signedIn && session.learningScope === learningScope } })
    if (action === 'prompt') {
      assert.ok(assigned.has(input.investigationId))
      prompts.push([input.investigationId, input.questionId, learningScope])
      const current = (await currentAssignments(records, connector.issuer, subject)).find(item => item.investigationId === input.investigationId)
      const readTicket = await issueShowcaseTicket(state, connector.issuer, subject, current, {
        key: stateKey('session', session.learningScope), revision: session.learningScope, expiresAt: now + 900_000,
      })
      return route.fulfill({ json: { investigationId: input.investigationId, questionId: input.questionId,
        question: investigationQuestions[input.questionId], readTicket, learningScope: session.learningScope } })
    }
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
  await first.getByText('Select an assigned investigation to ask the RUNOPS agent.').waitFor()
  assert.equal(await view(first, 'Open Quick Chat').count(), 0)
  await view(first, 'Close assistant').click()
  await first.goto(new URL('investigations', workspace).href)
  await heading(first, 'Investigations').waitFor()
  assert.equal(await first.getByRole('link', { name: new RegExp(caseB) }).count(), 0)

  const seen = []
  async function ask(caseId, question) {
    await first.getByRole('link', { name: new RegExp(caseId) }).click()
    await heading(first, 'Investigation ' + caseId).waitFor()
    await view(first, 'Ask about this investigation').click()
    await first.evaluate(() => { window.fixtureAgent = undefined; window.fixtureSent = undefined })
    await view(first, 'Open Quick Chat').click()
    await first.waitForFunction(() => window.fixtureAgent === 'fixture-agent', null, { timeout: 5000 }).catch(error => {
      throw new Error(`The fixed agent fixture did not mount. Actions: ${posts.join(', ')}. Browser errors: ${browserErrors.join('; ')}`, { cause: error })
    })
    assert.equal(await first.evaluate(() => window.fixtureNativeInput), false)
    assert.equal(await first.getByRole('textbox', { name: 'Approved investigation question' }).count(), 0)
    for (const label of Object.values(investigationQuestions)) assert.equal(await view(first, label).isDisabled(), true)
    await first.evaluate(() => window.fixtureReady())
    await view(first, investigationQuestions[question]).click()
    await first.getByText('Quick Chat acknowledged the prompt.').waitFor()
    const sent = await first.evaluate(() => window.fixtureSent)
    assert.deepEqual(sent?.split(String.fromCharCode(10)).slice(0, 2), [investigationQuestions[question], 'RUNOPS investigation reference: ' + caseId])
    const receipt = await first.evaluate(() => window.fixtureReadReceipt)
    await first.getByText(new RegExp(caseId + '.*' + receipt)).waitFor()
    seen.push([caseId, receipt])
    await view(first, 'Close assistant').click()
  }

  await ask(caseA, 'happened')
  const sameScope = session.learningScope
  assigned.add(caseB)
  await first.goto(new URL('investigations', workspace).href)
  await first.setViewportSize({ width: 390, height: 844 })
  await first.reload()
  await ask(caseB, 'missing')
  assigned.delete(caseB)
  await first.reload()
  await heading(first, 'Record unavailable').waitFor()
  assert.equal(await view(first, 'Ask about this investigation').count(), 0)
  await first.setViewportSize({ width: 1280, height: 720 })
  await first.goto(new URL('investigations', workspace).href)
  await ask(caseA, 'review')
  assert.deepEqual(prompts, [[caseA, 'happened', sameScope], [caseB, 'missing', sameScope], [caseA, 'review', sameScope]])
  assert.deepEqual(readerEvents.filter(event => event.event === 'quick_read_returned').map(event => [event.investigationId, event.receipt]), seen)
  assert.equal(new Set(seen.map(pair => pair[1])).size, 3)
  await first.goto(workspace.href)
  await heading(first, 'Operations overview').waitFor()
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
  await heading(first, 'Signed out of RUNOPS').waitFor()
  assert.equal(first.url(), new URL('signed-out', workspace).href)
  await heading(second, 'Operator sign-in').waitFor()
  await first.goto(new URL('signed-out?reason=unassigned', workspace).href)
  await heading(first, 'A workspace is next.').waitFor()
  await first.getByText(/Ask your RUNOPS workspace owner/).waitFor()
  assert.equal(await view(first, 'Try signing in again').count(), 0)
  await first.goto(new URL('signed-out?reason=sign-in#/workspace/settings', workspace).href)
  await view(first, 'Try signing in again').click()
  await heading(first, 'Settings').waitFor()
  assert.deepEqual(posts, ['begin-hosted-sign-in', 'finish-hosted-sign-in',
    ...Array.from({ length: 3 }, () => ['embed', 'check-scope', 'prompt', 'check-scope']).flat(),
    'sign-out', 'sign-out', 'begin-hosted-sign-in', 'finish-hosted-sign-in'])
  assert.deepEqual(external, [])
  assert.deepEqual(browserErrors, [])
  assert.equal((await first.request.get(new URL('api/quick/mcp', workspace).href)).status(), 404)
  console.log('Verified Settings return, guided A/B drawer, refreshed assignment and revocation, retry, cross-tab logout and inactive MCP.')
  await verifySignOutUpdates(browser, workspace)
  await verifyAccessScreens(browser, workspace, process.env.RUNOPS_AUTH_SCREENSHOTS)
} finally {
  globalThis.fetch = fetchUpstream
  await browser.close()
  await fixture?.close()
}

async function verifySignOutUpdates(browser, workspace) {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  const confirmationUrl = new URL('signed-out', workspace).href
  const signedOut = { signedIn: false, preview: false, hostedSignIn: true }
  let session = signedOut
  let holdNextRead = false
  const heldRead = Promise.withResolvers()
  let logoutAttempts = 0
  try {
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== workspace.origin || !url.pathname.startsWith(workspace.pathname)) return route.abort()
      if (url.pathname !== '/workspace/api/experience') return route.continue()
      if (request.method() === 'GET') {
        if (holdNextRead) {
          holdNextRead = false
          await heldRead.promise
          return route.fulfill({ json: signedOut, headers: { 'x-fixture-held-read': '1' } })
        }
        return route.fulfill({ json: session })
      }
      const { action } = request.postDataJSON()
      if (action === 'finish-hosted-sign-in') {
        session = { signedIn: true, preview: false, learningScope: randomUUID(), investigations: [], quickAvailable: false }
        return route.fulfill({ json: { ...session, returnPath: '/workspace/settings' } })
      }
      assert.equal(action, 'sign-out')
      session = signedOut
      if (++logoutAttempts === 1) return route.abort()
      return route.fulfill({ json: { ...session, logoutUrl: confirmationUrl } })
    })
    const confirmation = await context.newPage()
    await confirmation.addInitScript(() => {
      const fetchWithSignal = window.fetch.bind(window)
      window.fetch = async (url, options) => {
        // Deliver the delayed response even if its session check was aborted.
        if (url === '/workspace/api/experience' && options?.method === 'GET') {
          const response = await fetchWithSignal(url, { ...options, signal: undefined })
          if (response.headers.get('x-fixture-held-read')) {
            setTimeout(() => { document.documentElement.dataset.fixtureReadDelivered = 'true' }, 0)
          }
          return response
        }
        return fetchWithSignal(url, options)
      }
    })
    await confirmation.goto(confirmationUrl)
    await heading(confirmation, 'Signed out of RUNOPS').waitFor()
    holdNextRead = true
    const checked = confirmation.waitForRequest(request => request.method() === 'GET' && request.url().endsWith('/api/experience'))
    await confirmation.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
    await checked
    await heading(confirmation, 'Checking your RUNOPS session…').waitFor()

    const workspaceTab = await context.newPage()
    await workspaceTab.goto(new URL('auth/complete', workspace).href)
    await heading(workspaceTab, 'Settings').waitFor()
    await heading(confirmation, 'We couldn’t confirm sign-out.').waitFor()
    heldRead.resolve()
    await confirmation.waitForFunction(() => document.documentElement.dataset.fixtureReadDelivered === 'true')
    assert.equal(await heading(confirmation, 'Signed out of RUNOPS').count(), 0)

    await workspaceTab.evaluate(() => window.addEventListener('storage', event => {
      if (event.key === 'runops.operator-session-invalidation') document.documentElement.dataset.fixtureSessionInvalidated = 'true'
    }))
    await view(confirmation, 'Finish signing out').click()
    await workspaceTab.waitForFunction(() => document.documentElement.dataset.fixtureSessionInvalidated === 'true')
    await heading(workspaceTab, 'Operator sign-in').waitFor()
    await view(confirmation, 'Finish signing out').click()
    await heading(confirmation, 'Signed out of RUNOPS').waitFor()
    assert.equal(logoutAttempts, 2)
    console.log('Verified restored-page session checks, sibling sign-in, rejection of an older response, and sibling invalidation after a lost sign-out response.')
  } finally {
    heldRead.resolve()
    await context.close()
  }
}

async function verifyAccessScreens(browser, workspace, output) {
  if (output) await mkdir(output, { recursive: true })
  for (const [device, width, height] of [['desktop', 1440, 900], ['mobile', 390, 844]]) {
    for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width, height }, isMobile: device === 'mobile', hasTouch: device === 'mobile',
        reducedMotion: 'reduce', serviceWorkers: 'block' })
      let finishCallback = () => {}
      const callbackPending = new Promise(resolve => { finishCallback = resolve })
      let sessionResponse = { json: { signedIn: false, preview: false }, status: 200 }
      const submissions = []
      const unexpected = []
      const errors = []
      try {
        await context.addInitScript(appearance => {
          if (localStorage.getItem('runops.product.theme') === null) localStorage.setItem('runops.product.theme', appearance)
          Object.defineProperty(navigator, 'clipboard', { value: undefined })
        }, theme)
        await context.route('**/*', async route => {
          const request = route.request()
          const url = new URL(request.url())
          if (url.origin !== workspace.origin || !url.pathname.startsWith(workspace.pathname)) {
            unexpected.push(url.pathname)
            return route.abort()
          }
          if (url.pathname !== '/workspace/api/experience') return route.continue()
          if (request.method() === 'GET') return route.fulfill(sessionResponse)
          const { action } = request.postDataJSON()
          submissions.push(action)
          if (action === 'finish-hosted-sign-in') {
            await callbackPending
            return route.fulfill({ status: 401, json: { error: 'Fixture sign-in was not completed.' } })
          }
          assert.equal(action, 'sign-out')
          sessionResponse = { json: { signedIn: false, preview: false }, status: 200 }
          return route.fulfill({ json: { ...sessionResponse.json, logoutUrl: new URL('signed-out', workspace).href } })
        })
        const page = await context.newPage()
        page.on('pageerror', error => errors.push(error.message))
        page.on('console', message => {
          if (message.type() === 'error' && message.text().includes('Content Security Policy')) errors.push(message.text())
        })
        async function capture(state, title) {
          await heading(page, title).waitFor()
          await page.waitForFunction(expected => document.documentElement.dataset.theme === expected, theme)
          assert.equal(await page.locator('.operator-auth-story').isVisible(), device === 'desktop')
          assert.equal(await page.locator('.operator-auth-brand').getAttribute('href'), '/')
          const geometry = await page.locator('main').evaluate(element => ({ display: getComputedStyle(element).display,
            viewport: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }))
          assert.deepEqual(geometry, { display: device === 'desktop' ? 'grid' : 'block', viewport: width, scroll: width })
          if (output) await page.screenshot({ path: join(output, `${state}-${device}-${theme}.png`), animations: 'disabled' })
        }

        const complete = await page.goto(new URL('auth/complete', workspace).href)
        assert.equal(complete.headers()['cache-control'], 'private, no-store')
        assert.equal(complete.headers()['referrer-policy'], 'no-referrer')
        await page.getByRole('status').getByText('Checking identity and assignment').waitFor()
        const spinner = page.locator('.operator-auth-spinner')
        assert.equal(await spinner.evaluate(element => getComputedStyle(element).animationName), 'none')
        assert.equal(await page.getByRole('alert').count(), 0)
        await capture('complete', 'Checking your workspace access…')
        finishCallback()
        await capture('failed', 'We couldn’t complete sign-in.')
        assert.equal(new URL(page.url()).searchParams.get('reason'), 'sign-in')
        await view(page, 'Try signing in again').waitFor()

        await page.goto(new URL('signed-out?reason=unassigned', workspace).href)
        await capture('unassigned', 'A workspace is next.')
        await view(page, 'Copy access request').click()
        assert.match(await page.getByRole('textbox', { name: /Copy this request/ }).inputValue(), /assign my organization account/)
        assert.equal(await view(page, 'Try signing in again').count(), 0)
        assert.equal(await page.getByRole('link', { name: 'Return to operator workspace' }).getAttribute('href'), '/workspace/')
        assert.equal(await page.getByRole('link', { name: 'Return to public showcase' }).getAttribute('href'), '/')

        const signedOut = new URL('signed-out', workspace).href
        const logout = await page.goto(signedOut)
        assert.equal(logout.headers()['cache-control'], 'private, no-store')
        assert.equal(logout.headers()['referrer-policy'], 'no-referrer')
        await capture('signed-out', 'Signed out of RUNOPS')
        await view(page, 'Sign in again').waitFor()
        const opposite = theme === 'light' ? 'dark' : 'light'
        await view(page, `Use ${opposite} appearance`).click()
        assert.equal(await page.locator('html').getAttribute('data-theme'), opposite)

        for (const response of [{ json: { signedIn: true }, status: 200 }, { json: { error: 'Fixture unavailable.' }, status: 503 }]) {
          sessionResponse = response
          await page.reload()
          await heading(page, 'We couldn’t confirm sign-out.').waitFor()
          assert.equal(await heading(page, 'Signed out of RUNOPS').count(), 0)
          assert.equal(await page.locator('html').getAttribute('data-theme'), opposite)
        }
        assert.deepEqual(submissions, ['finish-hosted-sign-in'])
        await view(page, 'Finish signing out').click()
        await heading(page, 'Signed out of RUNOPS').waitFor()
        assert.deepEqual(submissions, ['finish-hosted-sign-in', 'sign-out'])
        assert.deepEqual(unexpected, [])
        assert.deepEqual(errors, [])
        console.log(`Verified actual auth routes in ${device} ${theme}, including sign-out confirmation and clipboard fallback.`)
      } finally {
        finishCallback()
        await context.close()
      }
    }
  }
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
