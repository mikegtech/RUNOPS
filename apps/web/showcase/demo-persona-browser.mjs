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
  const page = await browser.newPage({ viewport: { width, height: 900 }, isMobile: width < 700, hasTouch: width < 700,
    acceptDownloads: true, ...(opaque ? {} : { serviceWorkers: 'block' }) })
  if (!opaque) await page.addInitScript(() => {
    localStorage.setItem('runops.product.theme', 'dark')
    localStorage.setItem('runops.v1.showcase.preferences', JSON.stringify({ workspace: 'Reliability lab', environment: 'Staging' }))
  })
  const errors = []
  const unexpected = []
  let docsNavigation = false
  let docsRequest
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (docsNavigation && url.href === new URL(catalog.repository).href) {
      docsRequest = request
      return route.fulfill({ contentType: 'text/html', body: '<title>Repository fixture</title>' })
    }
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

    await page.reload()
    await hook('run').waitFor()
    assert.equal(await hook('result').count(), 0)
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
    await hook('assistant-open').click()
    assert.equal(await composer.inputValue(), '')
    assert.deepEqual(await page.context().cookies(), [])
    await hook('assistant-close').click()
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
    console.log(`Verified ${opaque ? 'opaque' : 'ordinary'} demo persona, drawer, full reload, catalog and resource navigation at ${width}px.`)
  } finally { await page.close() }
}
