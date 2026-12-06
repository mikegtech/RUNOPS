import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const site = new URL('../dist/showcase/', import.meta.url)
const catalog = JSON.parse(await readFile(new URL('../src/product/help/catalog.json', import.meta.url), 'utf8'))
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'"
const browser = await chromium.launch(process.env.SHOWCASE_CHROME_PATH ? { executablePath: process.env.SHOWCASE_CHROME_PATH } : {})

try {
  for (const opaque of [false, true]) {
    const server = await serve(opaque)
    const origin = `http://127.0.0.1:${server.address().port}`
    try {
      for (const width of [1440, 390]) await exercise(origin, width, opaque)
    } finally { await new Promise(resolve => server.close(resolve)) }
  }
} finally { await browser.close() }

async function serve(opaque) {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname
    if (path === '/workspace/api/experience') {
      const signedIn = request.headers.cookie?.includes('workspace-fixture=authorized')
      response.writeHead(signedIn ? 200 : 401, { 'Cache-Control': 'no-store' }).end(signedIn ? 'Private fixture' : '')
      return
    }
    const asset = /^\/assets\/[\w.-]+\.(?:css|js)$/.test(path)
    const file = asset ? path.slice(1) : path === '/demo/incident' ? 'demo/incident/index.html' : path === '/' ? 'index.html' : undefined
    if (!file || request.method !== 'GET') { response.writeHead(404).end(); return }
    try {
      const bytes = await readFile(new URL(file, site))
      response.writeHead(200, { 'Content-Type': !asset ? 'text/html; charset=UTF-8' : file.endsWith('.js') ? 'text/javascript' : 'text/css',
        'Content-Security-Policy': csp + (opaque ? '; sandbox allow-scripts allow-downloads' : ''),
        ...(asset ? { 'Access-Control-Allow-Origin': '*' } : {}),
      }).end(bytes)
    } catch { response.writeHead(404).end() }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return server
}

async function exercise(origin, width, opaque) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width < 700, hasTouch: width < 700,
    acceptDownloads: true, ...(opaque ? {} : { serviceWorkers: 'block' }) })
  const page = await context.newPage()
  if (!opaque) await page.addInitScript(() => {
    localStorage.setItem('runops.product.theme', 'dark')
    localStorage.setItem('runops.v1.showcase.preferences', JSON.stringify({ workspace: 'Reliability lab', environment: 'Staging' }))
  })
  const errors = []
  const unexpected = []
  let docsNavigation = false
  let probingIsolation = false
  let observedIsolation = false
  let docsRequest
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    const fromIsolationProbe = observedIsolation && (message.text() + message.location().url).includes('/workspace/api/experience')
    if (message.type() === 'error' && !fromIsolationProbe) errors.push(message.text())
  })
  await context.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (docsNavigation && url.href === new URL(catalog.repository).href) {
      docsRequest = request
      return route.fulfill({ contentType: 'text/html', body: '<title>Repository fixture</title>' })
    }
    if (probingIsolation && url.origin === origin && url.pathname === '/workspace/api/experience') return route.continue()
    if (url.origin === origin && request.method() === 'GET' && !url.search
      && (['/', '/demo/incident'].includes(url.pathname) || /^\/assets\/[\w.-]+$/.test(url.pathname))) return route.continue()
    unexpected.push(url.pathname)
    return route.abort()
  })
  const hook = name => page.locator(`[data-showcase-${name}]`)
  const button = name => page.getByRole('button', { name, exact: true }).filter({ visible: true })
  try {
    await page.goto(origin + '/demo/incident')
    await hook('investigation').waitFor()
    assert.equal(await page.evaluate(() => self.origin), opaque ? 'null' : origin)
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
    await button('Environment: Production').waitFor()
    await button('Operator account menu').click()
    await page.getByText('Synthetic demo user · Platform Reliability', { exact: true }).waitFor()
    await page.getByText('Morgan Ellis', { exact: true }).waitFor()
    await button('Dark appearance').click()
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')

    await hook('run').click()
    await hook('result').waitFor()
    await hook('assistant-open').click()
    const composer = page.getByRole('textbox', { name: 'Message the RUNOPS Assistant' })
    await composer.fill('A page-local draft')
    await button('Minimize assistant').click()
    await button('Resume assistant conversation').click()
    assert.equal(await composer.inputValue(), 'A page-local draft')
    await hook('assistant-close').click()
    await hook('result').waitFor()
    const fragment = new URL(page.url()).hash
    assert.match(fragment, /#demo-v1\.[\w-]+$/)
    assert.equal(new URL(page.url()).search, '')
    assert.doesNotMatch(atob(fragment.split('demo-v1.')[1].replaceAll('-', '+').replaceAll('_', '/')), /A page-local draft|cookie|token/)

    await page.reload()
    await hook('result').waitFor()
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
    await hook('assistant-open').click()
    assert.equal(await composer.inputValue(), '')
    assert.deepEqual(await page.context().cookies(), [])
    await hook('assistant-close').click()

    if (opaque) {
      await page.context().addCookies([{ url: origin, name: 'workspace-fixture', value: 'authorized', httpOnly: true, sameSite: 'Strict' }])
      const signedIn = await page.context().request.get(origin + '/workspace/api/experience')
      assert.equal(await signedIn.text(), 'Private fixture')
      probingIsolation = true
      observedIsolation = true
      const isolation = await page.evaluate(async () => {
        const denied = storage => { try { void window[storage].length; return false } catch { return true } }
        const readable = await fetch('/workspace/api/experience', { credentials: 'include' })
          .then(response => response.ok, () => false)
        return { local: denied('localStorage'), session: denied('sessionStorage'), readable }
      })
      assert.deepEqual(isolation, { local: true, session: true, readable: false })
      probingIsolation = false
      await page.context().clearCookies()
    }

    await button('Prepare approval request').click()
    await button('Approve revision 1').click()
    await button('Confirm approval').click()
    await button('Simulate authorized operation').click()
    await button('Verify operational state').waitFor()
    const executedUrl = page.url()
    await page.reload()
    await button('Verify operational state').click()
    await button('Inspect verification receipt').waitFor()
    const verifiedUrl = page.url()
    assert.notEqual(executedUrl, verifiedUrl)
    await page.goBack()
    await hook('result').waitFor()
    await page.goForward()
    await button('Inspect verification receipt').waitFor()
    await page.reload()
    await button('Inspect verification receipt').waitFor()

    // Loading a different checkpoint for the same route must replace the current projection in this document.
    await page.evaluate(() => { window.demoDocumentFixture = true })
    await page.goto(executedUrl)
    await button('Verify operational state').waitFor()
    assert.equal(await page.evaluate(() => window.demoDocumentFixture), true)
    assert.equal(page.url(), executedUrl)
    await page.goBack()
    await button('Inspect verification receipt').waitFor()
    assert.equal(page.url(), verifiedUrl)
    await page.goForward()
    await button('Verify operational state').waitFor()
    assert.equal(page.url(), executedUrl)
    await page.goto(verifiedUrl)
    await button('Inspect verification receipt').waitFor()

    const fresh = await context.newPage()
    try {
      await fresh.goto(executedUrl)
      await fresh.getByRole('button', { name: 'Verify operational state', exact: true }).waitFor()
      assert.equal(await fresh.locator('html').getAttribute('data-theme'), 'dark')
      await fresh.goto(verifiedUrl)
      await fresh.getByRole('button', { name: 'Inspect verification receipt', exact: true }).waitFor()
      assert.equal(fresh.url(), verifiedUrl)
    } finally { await fresh.close() }

    const savedState = new URL(verifiedUrl).hash.split('#').at(-1)
    await page.goto(origin + '/#/overview#' + savedState)
    await page.getByRole('heading', { name: 'Operations overview', exact: true }).waitFor()
    if (width < 700) await button('More').click()
    const incidentLink = hook('incident-link').filter({ visible: true })
    const incidentHref = '/demo/incident#/#' + savedState
    assert.equal(await incidentLink.getAttribute('href'), incidentHref)
    await incidentLink.click()
    await page.waitForURL(origin + incidentHref)
    await hook('result').waitFor()
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
    await page.reload()
    await hook('result').waitFor()
    await page.goto(verifiedUrl)
    await button('Inspect verification receipt').waitFor()

    await button('Operator account menu').click()
    await button('Sign out').click()
    const signOut = page.getByRole('dialog', { name: 'Sign out of demo session?', exact: true })
    await signOut.getByText('Demo preferences and simulated records survive when you reopen the saved demo URL. Free-text drafts clear on reload.', { exact: true }).waitFor()
    await signOut.getByRole('button', { name: 'Cancel', exact: true }).click()

    await button('Environment: Production').click()
    await button('Staging').click()
    await page.getByRole('heading', { name: 'Operations overview', exact: true }).waitFor()
    const checkpointUrl = (path) => {
      const url = new URL(page.url())
      url.hash = `#${path}#${url.hash.split('#').at(-1)}`
      return url.href
    }
    await page.goto(checkpointUrl('/approvals/APR-118'))
    await page.getByRole('heading', { name: 'Record unavailable', exact: true }).waitFor()
    await page.reload()
    await button('Environment: Staging').waitFor()
    await button('Environment: Staging').click()
    await button('Production').click()
    await page.getByRole('heading', { name: 'Operations overview', exact: true }).waitFor()
    await page.goto(checkpointUrl('/approvals/APR-118'))
    await button('Inspect verification receipt').waitFor()

    await button('Operator account menu').click()
    await button('Switch workspace').click()
    await button('Reliability lab').click()
    await page.getByRole('heading', { name: 'Operations overview', exact: true }).waitFor()
    await page.reload()
    await button('Operator account menu').click()
    await button('Switch workspace').click()
    const workspaceSelector = page.getByRole('dialog', { name: 'Workspace', exact: true })
    assert.equal(await workspaceSelector.getByRole('button', { name: 'Reliability lab', exact: true }).getAttribute('aria-pressed'), 'true')
    await workspaceSelector.getByRole('button', { name: 'Run team', exact: true }).click()
    await page.getByRole('heading', { name: 'Operations overview', exact: true }).waitFor()

    if (width < 700) await button('More').click()
    await button('Settings').click()
    await page.getByRole('button', { name: /^Reset this simulation/ }).click()
    await button('Reset simulation').click()
    await page.getByRole('heading', { name: 'Operations overview', exact: true }).waitFor()
    await page.reload()
    await page.getByRole('link', { name: /Runtime probe failures.*RUNOPS Test Agent/ }).first().waitFor()
    const decoded = atob(new URL(page.url()).hash.split('demo-v1.')[1].replaceAll('-', '+').replaceAll('_', '/'))
    assert.deepEqual(JSON.parse(decoded), ['Run team', 'Production', 'dark', []])

    if (width < 700) {
      await button('More').click()
      await page.getByRole('dialog', { name: 'Workspaces', exact: true }).getByRole('button', { name: 'Help & Resources', exact: true }).click()
    } else await button('Help & Resources').click()
    await button('General RUNOPS help').click()
    const [download] = await Promise.all([page.waitForEvent('download'), button('Download resource catalog').click()])
    assert.equal(download.suggestedFilename(), 'runops-resource-catalog-v1.1.json')
    assert.deepEqual(JSON.parse(await readFile(await download.path(), 'utf8')), catalog)
    const repository = page.getByRole('link', { name: 'Public RUNOPS repository', exact: true })
    assert.equal(await repository.getAttribute('target'), '_self')
    assert.match(await repository.getAttribute('rel'), /noreferrer/)
    docsNavigation = true
    await repository.click()
    await page.waitForURL(new URL(catalog.repository).href)
    assert.equal(docsRequest.isNavigationRequest(), true)
    assert.equal(docsRequest.headers().referer, undefined)
    assert.equal(page.context().pages().length, 1)
    assert.deepEqual(unexpected, [])
    assert.deepEqual(errors, [])
    console.log(`Verified ${opaque ? 'opaque' : 'ordinary'} incident links, saved URL and history restoration, sign-out copy, scoped reset, catalog and isolation at ${width}px.`)
  } finally { await context.close() }
}
