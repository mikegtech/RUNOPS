import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const base = new URL(process.argv[2] ?? 'http://localhost:4327')
assert.ok(base.hostname === 'localhost' && base.protocol === 'http:', 'operator browser checks require loopback')
const browser = await chromium.launch(process.env.SHOWCASE_CHROME_PATH ? { executablePath: process.env.SHOWCASE_CHROME_PATH } : {})
const question = 'What does the current evidence indicate for the RUNOPS demonstration workload?'
const staged = { investigationId: 'browser-fixture-case', question }
const firstScope = '5917bc93-4525-4990-9589-7a32f07d5ab8'
const secondScope = 'b7872542-c746-49fb-aced-3f4d08657259'
const normalized = {
  source: 'retained_live_bma', observedAt: '2026-12-02T12:00:00Z',
  view: {
    investigationId: staged.investigationId, status: 'blocked',
    evidence: [{ evidenceId: 'fixture-registry', source: 'registry', observedAt: '2026-12-02T12:00:00Z', summary: 'Fictional fixture observation.' }],
    recommendation: { explanation: 'Gather more evidence.', explanationOrigin: 'runops_normalized', disposition: 'ask_for_evidence', evidenceIds: ['fixture-registry'] },
  },
}

const button = (page, name) => page.getByRole('button', { name, exact: true })
const heading = (page, name) => page.getByRole('heading', { name, level: 1, exact: true })

async function startFixture({ holdEmbed = false, mismatchedScope, notification, lockUnavailable = false, holdSdkAck = false } = {}) {
  const browserContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  await browserContext.addInitScript(({ notification, lockUnavailable }) => {
    if (lockUnavailable) Object.defineProperty(navigator, 'locks', { value: undefined })
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'runops.operator-session-invalidation') {
        if (notification === 'blocked') throw new DOMException('Storage notifications disabled', 'SecurityError')
        if (notification === 'delayed') {
          window.flushFixtureNotification = () => setItem.call(this, key, value)
          return
        }
      }
      return setItem.call(this, key, value)
    }
  }, { notification, lockUnavailable })
  const page = await browserContext.newPage()
  let secondary
  let scopeChecks = 0
  let signIns = 0
  let session = { signedIn: true, preview: false, learningScope: firstScope, investigations: [], workspace: {
    fleet: [], investigation: normalized, stagedPrompt: staged,
  } }
  let waiting
  let waitingAction
  let fixedAgent
  function hold(action = 'prompt') {
    waitingAction = action
    waiting = { started: Promise.withResolvers(), reply: Promise.withResolvers(), finished: Promise.withResolvers() }
    return waiting
  }
  await browserContext.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== base.origin) return route.abort()
    if (url.pathname.includes('amazon-quicksight-embedding-sdk')) return route.fulfill({
      contentType: 'application/javascript',
      body: `export async function createEmbeddingContext() {
        return { async embedQuickChat(frame, content) {
          window.fixtureEmbeds = (window.fixtureEmbeds || 0) + 1;
          window.fixtureQuick = {
            sends: 0,
            agent: content.agentOptions?.fixedAgentId,
            frame() { frame.onChange({ eventName: 'FRAME_LOADED', eventLevel: 'INFO' }) },
            ready() { content.onMessage({ eventName: 'CONTENT_LOADED' }) },
            error() { frame.onChange({ eventName: 'FRAME_REMOVED', eventLevel: 'ERROR' }) }
          }
          return { async sendPrompt(prompt) {
            window.fixtureQuick.sends++;
            window.fixtureQuick.lastPrompt = prompt;
            if (${holdSdkAck}) return new Promise(resolve => {
              window.fixtureQuick.acknowledge = () => resolve({ success: true });
            });
            return { success: true };
          } };
        } };
      }
      export default { createEmbeddingContext };`,
    })
    if (url.pathname !== '/api/experience') return route.continue()
    if (request.method() === 'GET') {
      const active = request.frame().page() === secondary && session.learningScope === firstScope
        ? { signedIn: false, preview: true } : session
      return route.fulfill({ json: active })
    }
    const body = request.postDataJSON()
    if (body.action === 'sign-in' && request.frame().page() === secondary) {
      signIns++
      session = { ...session, learningScope: secondScope }
      return route.fulfill({ json: session })
    }
    assert.ok(['prompt', 'embed', 'check-scope'].includes(body.action), 'unexpected private action')
    const learningScope = session.learningScope
    const responseScope = body.action === mismatchedScope ? secondScope : learningScope
    const matches = session.signedIn && body.learningScope === learningScope
    if (body.action === 'check-scope') scopeChecks++
    else assert.equal(matches, true)
    fixedAgent = 'fictional-fixed-agent'
    const json = body.action === 'check-scope' ? { matches } :
      body.action === 'embed' ? { url: new URL('/fixture-embed', base).href, fixedAgentId: fixedAgent, learningScope: responseScope }
        : { ...staged, learningScope: responseScope }
    const deferred = waitingAction === body.action ? waiting : undefined
    if (deferred) {
      deferred.started.resolve()
      await deferred.reply.promise
    }
    await route.fulfill({ json }).catch(() => {})
    deferred?.finished.resolve()
  })
  await page.goto(base.href)
  await heading(page, 'Operations overview').waitFor()
  await button(page, 'What would you like to investigate?').click()
  const pendingEmbed = holdEmbed ? hold('embed') : undefined
  await button(page, 'Open Quick Chat').click()
  async function switchInSecondTab({ waitForSignIn = true } = {}) {
    secondary = await browserContext.newPage()
    await secondary.goto(base.href)
    await button(secondary, 'Open local preview').click()
    if (!waitForSignIn) return
    await heading(secondary, 'Operations overview').waitFor()
    if (notification) return
    await page.locator('#assistant[open]').waitFor({ state: 'hidden', timeout: 3000 })
    await heading(page, 'Operations overview').waitFor({ timeout: 3000 })
  }
  const controls = {
    switchInSecondTab,
    siblingSignedIn: () => heading(secondary, 'Operations overview').waitFor(),
    scopeChecks: () => scopeChecks,
    signIns: () => signIns,
    close: () => browserContext.close(),
  }
  if (pendingEmbed) {
    await pendingEmbed.started.promise
    return { page, pendingEmbed, ...controls }
  }
  if (mismatchedScope === 'embed' || lockUnavailable) return { page, ...controls }
  await page.waitForFunction(() => Boolean(window.fixtureQuick))
  assert.equal(await page.evaluate(() => window.fixtureQuick.agent), fixedAgent)
  const send = button(page, 'Send to Quick Chat')
  assert.equal(await send.isDisabled(), true)
  await page.evaluate(() => window.fixtureQuick.frame())
  assert.equal(await send.isDisabled(), true, 'FRAME_LOADED alone must not enable composer')
  await page.evaluate(() => window.fixtureQuick.ready())
  await send.waitFor()
  await page.waitForFunction(() => document.querySelector('button[aria-label="Send to Quick Chat"]:not(:disabled)'))
  return {
    page, send,
    hold, ...controls,
    signedOut() { session = { signedIn: false, preview: false } },
    setWorkspace(workspace) { session = { ...session, workspace } },
  }
}

try {
  const local = await browser.newPage({ serviceWorkers: 'block' })
  await local.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
  assert.equal((await local.goto(base.href)).status(), 200)
  await heading(local, 'Operator sign-in').waitFor()
  await button(local, 'Open local preview').click()
  await heading(local, 'Operations overview').waitFor()
  const active = await (await local.request.get(new URL('/api/experience', base).href)).json()
  assert.match(active.learningScope, /^[0-9a-f-]{36}$/)
  assert.equal((await (await local.request.get(new URL('/api/experience', base).href)).json()).learningScope, active.learningScope)
  await local.goto(new URL('/investigations', base).href)
  await button(local, 'Reserve investigation').click()
  await local.getByText('Synthetic investigation reserved for this preview session.').waitFor()
  await local.reload()
  await local.getByText('Check runtime availability', { exact: true }).filter({ visible: true }).last().waitFor()
  const denied = await local.request.post(new URL('/api/experience', base).href, {
    headers: { origin: base.origin }, data: { action: 'embed' },
  })
  assert.equal(denied.status(), 409)
  const nextPreview = await (await local.request.post(new URL('/api/experience', base).href, {
    headers: { origin: base.origin }, data: { action: 'sign-in', preview: true },
  })).json()
  assert.notEqual(nextPreview.learningScope, active.learningScope)
  const checkPreviewScope = await local.request.post(new URL('/api/experience', base).href, {
    headers: { origin: base.origin }, data: { action: 'check-scope', learningScope: nextPreview.learningScope },
  })
  assert.equal(checkPreviewScope.headers()['cache-control'], 'private, no-store')
  assert.deepEqual(await checkPreviewScope.json(), { matches: false })
  const signedOutPayload = await (await local.request.post(new URL('/api/experience', base).href, {
    headers: { origin: base.origin }, data: { action: 'sign-out' },
  })).json()
  assert.equal(signedOutPayload.learningScope, undefined)
  await local.reload()
  await button(local, 'Open local preview').click()
  const unknown = await local.goto(new URL('/outside-workspace', base).href)
  assert.equal(unknown.status(), 404)
  await heading(local, 'Page unavailable').waitFor()
  await local.close()
  console.log('Verified private route refresh, isolated loopback reservations and preview embed denial')

  const good = await startFixture()
  await good.send.click()
  await good.page.getByText('Quick Chat acknowledged the prompt.').waitFor()
  assert.equal(await good.page.evaluate(() => window.fixtureQuick.sends), 1)
  assert.equal(await good.page.evaluate(() => window.fixtureQuick.lastPrompt), question + '\nRUNOPS investigation reference: ' + staged.investigationId)
  await button(good.page, 'Help & AWS resources').click()
  await good.page.getByRole('dialog', { name: 'Help & Resources', exact: true }).waitFor()
  await button(good.page, 'Operational assistant').click()
  await good.page.getByRole('dialog', { name: 'RUNOPS Assistant', exact: true }).waitFor()
  assert.equal(await good.page.evaluate(() => window.fixtureEmbeds), 1)
  assert.equal(await good.page.evaluate(() => window.fixtureQuick.sends), 1)
  await button(good.page, 'Close assistant').click()
  await good.page.goto(new URL('/investigations/' + staged.investigationId, base).href)
  await good.page.getByRole('heading', { name: 'Retained managed-agent evidence' }).waitFor()
  await good.page.getByText('openai.gpt-5.6-luna', { exact: true }).waitFor()
  assert.equal(await good.page.getByText('Fresh managed investigation', { exact: false }).count(), 0)

  const registryEvidence = good.page.getByRole('button', { name: /Agent Registry.*Fictional fixture observation/ })
  const evidenceDialog = good.page.getByRole('dialog', { name: 'Agent Registry', exact: true })
  const help = good.page.getByRole('dialog', { name: 'Help & Resources', exact: true })
  await registryEvidence.click()
  await button(evidenceDialog, 'Help with this record').click()
  await help.locator('.help-context').getByText(/Agent Registry/).waitFor()
  good.setWorkspace(undefined) // Refresh revokes the workspace while retaining the authenticated scope.
  await good.page.locator('main h1').getByText('Record unavailable', { exact: true }).waitFor()
  await help.getByText('This record is unavailable in the current workspace.', { exact: true }).waitFor()
  await button(help, 'Close Help').click()
  assert.equal(await evidenceDialog.count(), 0)
  assert.equal(await good.page.getByText('Fictional fixture observation.', { exact: true }).count(), 0)

  good.setWorkspace({ fleet: [], investigation: normalized, stagedPrompt: staged })
  await registryEvidence.click()
  await evidenceDialog.waitFor()
  good.setWorkspace({ fleet: [], investigation: { ...normalized, view: { ...normalized.view, evidence: [], recommendation: undefined } } })
  await evidenceDialog.waitFor({ state: 'hidden' })
  assert.equal(await good.page.getByText('Fictional fixture observation.', { exact: true }).count(), 0)
  console.log('Verified same-session workspace and individual evidence withdrawal clear both Help and private overlays')
  await good.close()
  console.log('Verified registered-user SDK contract, fixed agent selection, gated prompt and retained evidence presentation')

  const frame = await startFixture()
  const heldFrame = frame.hold()
  await frame.send.click()
  await heldFrame.started.promise
  await frame.page.evaluate(() => window.fixtureQuick.error())
  heldFrame.reply.resolve()
  await heldFrame.finished.promise
  await frame.page.getByRole('alert').filter({ hasText: 'Quick Chat could not render.' }).waitFor()
  assert.equal(await frame.send.isDisabled(), true)
  assert.equal(await frame.page.evaluate(() => window.fixtureQuick.sends), 0)
  await frame.close()

  const signedOut = await startFixture()
  const heldSignOut = signedOut.hold()
  await signedOut.send.click()
  await heldSignOut.started.promise
  signedOut.signedOut()
  await heading(signedOut.page, 'Operator sign-in').waitFor()
  heldSignOut.reply.resolve()
  await heldSignOut.finished.promise
  assert.equal(await signedOut.page.evaluate(() => window.fixtureQuick.sends), 0)
  await signedOut.close()
  console.log('Verified late frame error and session loss cancel an in-flight staged prompt without SDK submission')

  const heldPrompt = await startFixture()
  const pendingPrompt = heldPrompt.hold()
  await heldPrompt.send.click()
  await pendingPrompt.started.promise
  await heldPrompt.switchInSecondTab()
  pendingPrompt.reply.resolve()
  await pendingPrompt.finished.promise
  assert.equal(await heldPrompt.page.evaluate(() => window.fixtureQuick.sends), 0)
  await heldPrompt.close()

  const heldEmbed = await startFixture({ holdEmbed: true })
  await heldEmbed.switchInSecondTab()
  heldEmbed.pendingEmbed.reply.resolve()
  await heldEmbed.pendingEmbed.finished.promise
  assert.equal(await heldEmbed.page.evaluate(() => window.fixtureEmbeds ?? 0), 0)
  await heldEmbed.close()
  console.log('Verified immediate two-tab invalidation for held prompt and embed with unchanged question and investigation ID')

  for (const notification of ['blocked', 'delayed']) {
    const stalePrompt = await startFixture({ notification })
    const prompt = stalePrompt.hold()
    await stalePrompt.send.click()
    await prompt.started.promise
    await stalePrompt.switchInSecondTab()
    assert.equal(await stalePrompt.send.isVisible(), true, 'stale drawer still mounted without notification')
    prompt.reply.resolve()
    await prompt.finished.promise
    await stalePrompt.page.locator('#assistant[open]').waitFor({ state: 'hidden', timeout: 3000 })
    assert.equal(stalePrompt.scopeChecks(), 2, 'final authenticated scope check rejected the old prompt')
    assert.equal(await stalePrompt.page.evaluate(() => window.fixtureQuick.sends), 0)
    await stalePrompt.close()

    const staleEmbed = await startFixture({ holdEmbed: true, notification })
    await staleEmbed.switchInSecondTab()
    assert.equal(await staleEmbed.page.locator('#assistant[open]').count(), 1)
    staleEmbed.pendingEmbed.reply.resolve()
    await staleEmbed.pendingEmbed.finished.promise
    await staleEmbed.page.locator('#assistant[open]').waitFor({ state: 'hidden', timeout: 3000 })
    assert.equal(staleEmbed.scopeChecks(), 1, 'final scope check rejected the old embed')
    assert.equal(await staleEmbed.page.evaluate(() => window.fixtureEmbeds ?? 0), 0)
    await staleEmbed.close()
  }
  console.log('Verified authoritative scope rechecks refuse stale embed and prompt when tab notifications are blocked or delayed')

  const serialized = await startFixture({ notification: 'blocked' })
  const check = serialized.hold('check-scope')
  await serialized.send.click()
  await check.started.promise
  await serialized.switchInSecondTab({ waitForSignIn: false })
  await serialized.page.waitForFunction(async () => (await navigator.locks.query()).pending.length === 1)
  assert.equal(serialized.signIns(), 0, 'the identity switch waits for a held handoff check')
  check.reply.resolve()
  await serialized.page.waitForFunction(() => window.fixtureQuick.sends === 1)
  await serialized.siblingSignedIn()
  assert.equal(serialized.signIns(), 1)
  await serialized.close()

  const pendingAck = await startFixture({ holdSdkAck: true })
  await pendingAck.send.click()
  await pendingAck.page.waitForFunction(() => Boolean(window.fixtureQuick.acknowledge))
  await pendingAck.switchInSecondTab()
  assert.equal(pendingAck.signIns(), 1, 'a provider acknowledgement cannot hold the session lock')
  await pendingAck.page.evaluate(() => window.fixtureQuick.acknowledge())
  assert.equal(await pendingAck.page.getByText('Quick Chat acknowledged the prompt.').count(), 0)
  await pendingAck.close()

  const lostCheck = await startFixture()
  const timedOut = lostCheck.hold('check-scope')
  await lostCheck.send.click()
  await timedOut.started.promise
  await lostCheck.page.locator('#assistant[open]').waitFor({ state: 'hidden', timeout: 4500 })
  timedOut.reply.resolve()
  await timedOut.finished.promise
  assert.equal(await lostCheck.page.evaluate(() => window.fixtureQuick.sends), 0)
  await lostCheck.close()
  console.log('Verified bounded scope checks, serialized identity changes, and lock release before SDK acknowledgement')

  const unavailable = await startFixture({ lockUnavailable: true })
  await unavailable.page.getByRole('alert').filter({ hasText: 'This browser cannot synchronize operator sessions' }).waitFor()
  assert.equal(await unavailable.page.evaluate(() => window.fixtureEmbeds ?? 0), 0)
  assert.equal(unavailable.scopeChecks(), 0)
  await unavailable.close()

  const wrongScopePrompt = await startFixture({ mismatchedScope: 'prompt' })
  await wrongScopePrompt.send.click()
  await wrongScopePrompt.page.getByRole('alert').filter({ hasText: 'Quick Chat submission could not be confirmed.' }).waitFor()
  assert.equal(await wrongScopePrompt.page.evaluate(() => window.fixtureQuick.sends), 0)
  await wrongScopePrompt.close()

  const wrongScopeEmbed = await startFixture({ mismatchedScope: 'embed' })
  await wrongScopeEmbed.page.getByRole('alert').filter({ hasText: 'Quick Chat could not render.' }).waitFor()
  assert.equal(await wrongScopeEmbed.page.evaluate(() => window.fixtureEmbeds ?? 0), 0)
  await wrongScopeEmbed.close()
  console.log('Verified prompt and embed responses with a mismatched scope are rejected before SDK use')
} finally {
  await browser.close()
}
