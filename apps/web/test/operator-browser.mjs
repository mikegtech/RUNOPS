import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const base = new URL(process.argv[2] ?? 'http://localhost:4327')
assert.ok(base.hostname === 'localhost' && base.protocol === 'http:', 'operator browser checks require loopback')
const browser = await chromium.launch(process.env.SHOWCASE_CHROME_PATH ? { executablePath: process.env.SHOWCASE_CHROME_PATH } : {})
const question = 'What does the current evidence indicate for the RUNOPS demonstration workload?'
const staged = { investigationId: 'browser-fixture-case', question }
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

async function startFixture() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  let session = { signedIn: true, preview: false, investigations: [], workspace: {
    fleet: [], investigation: normalized, stagedPrompt: staged,
  } }
  let waiting
  let fixedAgent
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== base.origin) return route.abort()
    if (url.pathname.includes('amazon-quicksight-embedding-sdk')) return route.fulfill({
      contentType: 'application/javascript',
      body: `export async function createEmbeddingContext() {
        return { async embedQuickChat(frame, content) {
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
            return { success: true };
          } };
        } };
      }
      export default { createEmbeddingContext };`,
    })
    if (url.pathname !== '/api/experience') return route.continue()
    if (request.method() === 'GET') return route.fulfill({ json: session })
    const body = request.postDataJSON()
    if (body.action === 'embed') {
      fixedAgent = 'fictional-fixed-agent'
      return route.fulfill({ json: { url: new URL('/fixture-embed', base).href, fixedAgentId: fixedAgent } })
    }
    assert.equal(body.action, 'prompt', 'unexpected private action')
    const deferred = waiting
    if (deferred) {
      deferred.started.resolve()
      await deferred.reply.promise
    }
    await route.fulfill({ json: staged }).catch(() => {})
    deferred?.finished.resolve()
  })
  await page.goto(base.href)
  await heading(page, 'Operations overview').waitFor()
  await button(page, 'What would you like to investigate?').click()
  await button(page, 'Open Quick Chat').click()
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
    hold() {
      waiting = { started: Promise.withResolvers(), reply: Promise.withResolvers(), finished: Promise.withResolvers() }
      return waiting
    },
    signedOut() { session = { signedIn: false, preview: false } },
  }
}

try {
  const local = await browser.newPage({ serviceWorkers: 'block' })
  await local.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort())
  assert.equal((await local.goto(base.href)).status(), 200)
  await heading(local, 'Operator sign-in').waitFor()
  await button(local, 'Open local preview').click()
  await heading(local, 'Operations overview').waitFor()
  await local.goto(new URL('/investigations', base).href)
  await button(local, 'Reserve investigation').click()
  await local.getByText('Synthetic investigation reserved for this preview session.').waitFor()
  await local.reload()
  await local.getByText('Check runtime availability', { exact: true }).filter({ visible: true }).last().waitFor()
  const denied = await local.request.post(new URL('/api/experience', base).href, {
    headers: { origin: base.origin }, data: { action: 'embed' },
  })
  assert.equal(denied.status(), 409)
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
  await button(good.page, 'Close assistant').click()
  await good.page.goto(new URL('/investigations/' + staged.investigationId, base).href)
  await good.page.getByRole('heading', { name: 'Retained managed-agent evidence' }).waitFor()
  await good.page.getByText('openai.gpt-5.6-luna', { exact: true }).waitFor()
  assert.equal(await good.page.getByText('Fresh managed investigation', { exact: false }).count(), 0)
  await good.page.close()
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
  await frame.page.close()

  const signedOut = await startFixture()
  const heldSignOut = signedOut.hold()
  await signedOut.send.click()
  await heldSignOut.started.promise
  signedOut.signedOut()
  await heading(signedOut.page, 'Operator sign-in').waitFor()
  heldSignOut.reply.resolve()
  await heldSignOut.finished.promise
  assert.equal(await signedOut.page.evaluate(() => window.fixtureQuick.sends), 0)
  await signedOut.page.close()
  console.log('Verified late frame error and session loss cancel an in-flight staged prompt without SDK submission')
} finally {
  await browser.close()
}
