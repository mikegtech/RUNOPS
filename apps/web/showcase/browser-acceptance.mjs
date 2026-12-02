import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'

const [origin = 'http://127.0.0.1:4326', output = '/tmp/runops-showcase-acceptance'] = process.argv.slice(2)
const base = new URL(origin)
await mkdir(output, { recursive: true })
const browser = await chromium.launch(process.env.SHOWCASE_CHROME_PATH ? { executablePath: process.env.SHOWCASE_CHROME_PATH } : {})
const viewports = [
  ['desktop', 1440, 900], ['laptop', 1280, 800], ['tablet', 768, 1024], ['mobile', 390, 844], ['compact', 360, 800],
]
const outcomes = []

async function visit(page, path = '/') {
  await page.goto(new URL(path, base).href)
  await page.locator('main h1').waitFor()
}

async function geometry(page, width, step) {
  const dimensions = await page.evaluate(() => {
    const html = document.documentElement
    return { scroll: html.scrollWidth, client: html.clientWidth, viewport: visualViewport?.width ?? innerWidth }
  })
  assert.ok(dimensions.scroll <= Math.min(width, dimensions.client), step + ' document overflow')
  assert.ok(dimensions.viewport <= width + 1, step + ' widened visual viewport')
}

function button(page, name) { return page.getByRole('button', { name, exact: true }) }
function heading(page, name) { return page.getByRole('heading', { level: 1, name, exact: true }) }
function modal(page, name) { return page.getByRole('dialog', { name, exact: true }) }
function drawer(page) { return modal(page, 'RUNOPS Assistant') }

async function viewTheme(page, theme) {
  if (await page.locator('html').getAttribute('data-theme') === theme) return
  await page.getByRole('button', { name: 'Operator account menu', exact: true }).filter({ visible: true }).click()
  await button(page, theme === 'dark' ? 'Dark appearance' : 'Light appearance').click()
  assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
}

async function referenceScreens(page, name, width, height) {
  await visit(page)
  await heading(page, 'Operations overview').waitFor()
  await geometry(page, width, 'Overview')
  const opener = button(page, 'What would you like to investigate?')
  for (const theme of ['light', 'dark']) {
    await viewTheme(page, theme)
    await page.screenshot({ path: join(output, `${name}-${theme}-overview.png`), fullPage: true })
    await opener.focus()
    await opener.press('Enter')
    await drawer(page).waitFor()
    const size = await drawer(page).boundingBox()
    assert.ok(size && Math.abs(size.width - (width <= 700 ? width : 476)) <= 1, 'drawer width')
    await page.screenshot({ path: join(output, `${name}-${theme}-assistant.png`) })
    if (width > 700) {
      await button(page, 'Expand drawer').click()
      assert.ok(Math.abs((await drawer(page).boundingBox()).width - Math.min(780, width)) <= 1)
      await button(page, 'Collapse expanded drawer').click()
    }
    const composer = page.getByRole('textbox', { name: 'Message the RUNOPS Assistant' })
    await composer.fill('A draft to preserve')
    await button(page, 'Minimize assistant').click()
    await drawer(page).waitFor({ state: 'hidden' })
    await button(page, 'Resume assistant conversation').click()
    await drawer(page).waitFor()
    assert.equal(await composer.inputValue(), 'A draft to preserve')
    if (width <= 700) {
      await composer.focus()
      await page.setViewportSize({ width, height: height - 250 })
      await page.waitForFunction(() => {
        const composer = document.querySelector('.composer')
        return composer?.getBoundingClientRect().bottom <= (visualViewport?.height ?? innerHeight) + 2
      })
      await page.setViewportSize({ width, height })
    }
    await button(page, 'Close assistant').click()
    await drawer(page).waitFor({ state: 'hidden' })
    assert.equal(await opener.evaluate(element => document.activeElement === element), true, 'resumed drawer restores original focus')
    await opener.focus()
    await opener.press('Enter')
    await drawer(page).waitFor()
    await page.keyboard.press('Escape')
    await drawer(page).waitFor({ state: 'hidden' })
    assert.equal(await opener.evaluate(element => document.activeElement === element), true, 'drawer restores focus')
  }
  await page.reload()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
}

async function exerciseRoutes(page, width) {
  await visit(page, '/#/agents')
  await heading(page, 'Agent fleet').waitFor()
  await geometry(page, width, 'Fleet')
  assert.equal(await page.locator('.desktoplist').isVisible(), width > 900)
  assert.equal(await page.locator('.mobilelist').isVisible(), width <= 900)
  await page.getByRole('textbox', { name: 'Search agents' }).fill('RUNOPS Test Agent')
  assert.equal(await page.locator('main').getByRole('link', { name: /RUNOPS Test Agent/ }).filter({ visible: true }).count(), 1)
  await page.locator('main').getByRole('link', { name: /RUNOPS Test Agent/ }).filter({ visible: true }).click()
  await heading(page, 'RUNOPS Test Agent').waitFor()
  await page.waitForFunction(() => document.activeElement === document.querySelector('#workspace'))
  await page.reload()
  await heading(page, 'RUNOPS Test Agent').waitFor()
  await page.goBack()
  await heading(page, 'Agent fleet').waitFor()
  await page.goForward()
  await heading(page, 'RUNOPS Test Agent').waitFor()

  const destinations = [
    ['applications', 'Applications'], ['applications/RUNOPS', 'RUNOPS'], ['work', 'Operational work'],
    ['observability', 'Observability'], ['security', 'Security & governance'], ['knowledge', 'Knowledge'],
    ['knowledge/RB-012', 'Runtime containment and recovery'], ['approvals', 'Approval inbox'], ['connections', 'Connections'],
    ['settings', 'Settings'], ['agents/missing', 'Record unavailable'], ['unknown', 'Page unavailable'],
  ]
  for (const [route, title] of destinations) {
    await visit(page, '/#/' + route)
    await heading(page, title).waitFor()
    await geometry(page, width, title)
  }
  if (width <= 700) {
    await button(page, 'More').click()
    await modal(page, 'Workspaces').waitFor()
    await button(page, 'Connections').click()
    await heading(page, 'Connections').waitFor()
  }
}

async function journey(page, name) {
  await visit(page, '/')
  await page.getByRole('link', { name: /Runtime probe failures.*RUNOPS Test Agent/ }).first().click()
  await heading(page, 'RUNOPS Test Agent').waitFor()
  await button(page, 'Investigate agent').click()
  await drawer(page).waitFor()
  assert.match(await drawer(page).locator('.chatcontext').innerText(), /RUNOPS Test Agent/)
  await button(page, 'Request an investigation').click()
  await drawer(page).locator('[data-showcase-assistant-reply]').waitFor()
  await page.screenshot({ path: join(output, name + '-journey-context.png') })
  await button(page, 'Open INV-042').click()
  await heading(page, 'Runtime probe failures').waitFor()
  for (const evidence of ['Managed session receipt', 'Scoped MCP tool receipt']) {
    await page.getByRole('button', { name: new RegExp(evidence) }).first().click()
    await modal(page, evidence).waitFor()
    await button(page, 'Close dialog').click()
  }
  assert.match(await page.locator('[data-showcase-result]').innerText(), /target-bound quarantine proposal/)
  await button(page, 'Attempt without authorization').click()
  const denied = modal(page, 'Independent enforcement')
  await denied.waitFor()
  assert.match(await denied.innerText(), /Execution denied/)
  assert.match(await denied.innerText(), /No operation applied/)
  await page.screenshot({ path: join(output, name + '-journey-denial.png') })
  await button(page, 'Review approval workflow').click()
  const authorize = async operation => {
    await heading(page, operation).waitFor()
    await button(page, 'Approve revision 1').click()
    const confirm = modal(page, 'Approve this revision?')
    await confirm.waitFor()
    assert.match(await confirm.innerText(), /RUNOPS Test Agent/)
    assert.match(await confirm.innerText(), /Single agent/)
    await button(page, 'Confirm approval').click()
    await button(page, 'Simulate authorized operation').click()
    await button(page, 'Verify operational state').click()
    await button(page, 'Inspect verification receipt').waitFor()
  }
  await authorize('Quarantine agent')
  await page.screenshot({ path: join(output, name + '-journey-verified.png'), fullPage: true })
  await button(page, 'Request reinstatement').click()
  await authorize('Reinstate agent')
  await page.getByRole('link', { name: 'Return to overview', exact: true }).click()
  await heading(page, 'Operations overview').waitFor()
  await visit(page, '/#/approvals/APR-117')
  await button(page, 'Approve revision 1').click()
  await button(page, 'Confirm approval').click()
  await button(page, 'Change proposed scope').click()
  await page.getByText('Authorization invalidated', { exact: true }).waitFor()
  assert.equal(await button(page, 'Simulate authorized operation').count(), 0)
  await button(page, 'Submit revision 2 for review').click()
  await button(page, 'Advance to expiration').click()
  await page.getByText('Expired', { exact: true }).first().waitFor()
  assert.equal(await button(page, 'Simulate authorized operation').count(), 0)
  await visit(page, '/#/settings')
  await page.getByRole('button', { name: /Reset this simulation/ }).click()
  await button(page, 'Reset simulation').click()
  await heading(page, 'Operations overview').waitFor()
  await page.getByRole('link', { name: /Runtime probe failures.*RUNOPS Test Agent/ }).first().waitFor()
}

try {
  for (const [name, width, height] of viewports) {
    const page = await browser.newPage({
      viewport: { width, height }, isMobile: width <= 700, hasTouch: width <= 700, reducedMotion: 'reduce', serviceWorkers: 'block',
    })
    const errors = []
    await page.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== base.origin || request.method() !== 'GET' || url.search
        || !(/^\/assets\/[\w.-]+$/.test(url.pathname) || ['/', '/demo/incident', '/demo/incident/', '/version.json'].includes(url.pathname))) {
        errors.push('Unexpected request: ' + url.pathname)
        return route.abort()
      }
      return route.continue()
    })
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await referenceScreens(page, name, width, height)
    await exerciseRoutes(page, width)
    await visit(page, '/demo/incident')
    await heading(page, 'Runtime probe failures').waitFor()
    assert.equal((await page.reload()).status(), 200)
    await heading(page, 'Runtime probe failures').waitFor()
    if (name === 'desktop' || name === 'mobile') {
      await page.evaluate(() => localStorage.clear())
      await page.goto(base.href)
      await page.reload()
      await journey(page, name)
    }
    assert.deepEqual(errors, [])
    outcomes.push({ viewport: [width, height], name, light: true, dark: true, drawer: true, routeRefresh: true,
      journey: name === 'desktop' || name === 'mobile', unexpectedRequests: 0 })
    console.log(`Verified ${name} (${width} × ${height})`)
    await page.close()
  }
  await writeFile(join(output, 'browser-acceptance.json'), JSON.stringify(outcomes, null, 2) + '\n')
} finally {
  await browser.close()
}
