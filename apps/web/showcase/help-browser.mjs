import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'

const [origin = 'http://127.0.0.1:4331', output = '/tmp/runops-v11-help'] = process.argv.slice(2)
const catalog = JSON.parse(await readFile(new URL('../src/product/help/catalog.json', import.meta.url)))
await mkdir(output, { recursive: true })
const browser = await chromium.launch(process.env.SHOWCASE_CHROME_PATH ? { executablePath: process.env.SHOWCASE_CHROME_PATH } : {})
const sizes = [['desktop', 1440, 900], ['laptop', 1280, 800], ['tablet', 768, 1024], ['mobile', 390, 844], ['compact', 360, 800]]
const results = []
const button = (host, name) => host.getByRole('button', { name, exact: true })
const drawer = (page) => page.getByRole('dialog', { name: 'Help & Resources', exact: true })
const assistant = (page) => page.getByRole('dialog', { name: 'RUNOPS Assistant', exact: true })
const contextText = (page) => drawer(page).locator('.help-context')
const knowledgeInput = (page) => drawer(page).getByRole('textbox', { name: 'Ask AWS Knowledge', exact: true })
const guide = (page, title) => drawer(page).locator('.resource-card').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
  .getByRole('button', { name: 'Integration guide & qualification' })

async function visit(page, path, title) {
  await page.goto(origin + path)
  await page.getByRole('heading', { level: 1, name: title, exact: true }).waitFor()
}

async function openHelp(page, width) {
  if (width <= 700) {
    await button(page, 'More').click()
    await button(page.getByRole('dialog', { name: 'Workspaces' }), 'Help & Resources').click()
  } else await button(page, 'Help & Resources').click()
  await drawer(page).waitFor()
  assert.equal(await page.locator('#assistant[open]').count(), 0)
}

async function closeHelp(page) {
  await button(drawer(page), 'Close Help').click()
  await drawer(page).waitFor({ state: 'hidden' })
}

async function geometry(page, width) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)
  const bounds = await drawer(page).boundingBox()
  assert.ok(bounds && Math.abs(bounds.width - (width <= 700 ? width : 520)) <= 1)
  const screen = await page.evaluate(() => ({ width: document.documentElement.clientWidth, height: visualViewport.height }))
  assert.ok(screen.width <= width && bounds.height <= screen.height + 1)
}

async function runJourney(page, width, name, requests) {
  await visit(page, '/#/agents', 'Agent fleet')
  await openHelp(page, width)
  assert.match(await contextText(page).innerText(), /Agent Fleet/)
  for (const resource of ['Bedrock Managed Agents', 'AgentCore Runtime', 'Agent Registry', 'Coding Agent Insights']) {
    await drawer(page).getByRole('heading', { name: resource, exact: true }).waitFor()
  }
  await closeHelp(page)
  await button(page, 'Operator account menu').filter({ visible: true }).click()
  await button(page.getByRole('dialog', { name: 'Operator account' }), 'Help and feedback').click()
  await drawer(page).getByRole('heading', { name: 'Help, walkthroughs & feedback' }).waitFor()
  await drawer(page).getByRole('button', { name: /RUNOPS Supervisor/ }).click()
  await page.getByRole('heading', { name: 'RUNOPS Supervisor', level: 1 }).waitFor()
  assert.match(await contextText(page).innerText(), /RUNOPS Supervisor/)
  await guide(page, 'Bedrock Managed Agents').click()
  await drawer(page).getByRole('heading', { name: 'Qualification in RUNOPS' }).waitFor()
  assert.match(await drawer(page).innerText(), /openai\.gpt-5\.6-luna/)
  await drawer(page).getByText('Implementation path', { exact: true }).click()
  await drawer(page).getByText('When it does not work', { exact: true }).waitFor()
  await page.screenshot({ path: join(output, name + '-bma-guide.png'), animations: 'disabled' })
  await closeHelp(page)

  await openHelp(page, width)
  await button(drawer(page), 'General RUNOPS help').click()
  await drawer(page).getByRole('button', { name: /Observability · Token usage/ }).click()
  await page.getByRole('heading', { name: 'Observability', level: 1 }).waitFor()
  await drawer(page).waitFor()
  await closeHelp(page)
  const signal = page.getByRole('combobox', { name: 'Signal' })
  assert.equal(await signal.inputValue(), 'token-usage')
  await signal.selectOption('error-rate')
  await signal.selectOption('token-usage')
  await openHelp(page, width)
  assert.match(await contextText(page).innerText(), /Token usage/)
  assert.deepEqual(await drawer(page).locator('.resource-card h4').allTextContents(), ['Coding Agent Insights', 'CloudWatch Omni'])
  await closeHelp(page)
  await visit(page, '/demo/incident', 'Runtime probe failures')
  await openHelp(page, width)
  await guide(page, 'AgentCore Gateway').click()
  await drawer(page).getByText('Scoped AgentCore Gateway MCP reads', { exact: true }).waitFor()
  await closeHelp(page)

  await visit(page, '/#/connections', 'Connections')
  await page.locator('main button.tile').filter({ hasText: 'Amazon Quick' }).click()
  const details = page.getByRole('dialog', { name: 'Amazon Quick', exact: true })
  await button(details, 'Help & AWS resources').click()
  await drawer(page).getByRole('heading', { name: 'Amazon Quick', exact: true }).waitFor()
  await button(drawer(page), 'Ask AWS Knowledge about Q').click()
  await button(drawer(page), 'What permissions does this service require?').click()
  const reply = drawer(page).locator('.knowledge-message').filter({ hasText: 'AWS Knowledge · illustrative response' })
  assert.match(await reply.innerText(), /registered Quick user/)
  assert.ok((await reply.getByRole('link').count()) >= 2)
  for (const link of await reply.getByRole('link').all()) assert.equal(await link.getAttribute('rel'), 'noopener noreferrer')
  await knowledgeInput(page).fill('Draft reserved for Quick')
  await button(drawer(page), 'Operational assistant').click()
  await assistant(page).waitFor()
  assert.equal(await page.locator('#help-drawer[open]').count(), 0)
  assert.equal(await assistant(page).getByText('Draft reserved for Quick').count(), 0)
  await button(assistant(page), 'Help & AWS resources').click()
  await drawer(page).waitFor()
  assert.equal(await page.locator('#assistant[open]').count(), 0)
  assert.match(await contextText(page).innerText(), /Connections \/ Amazon Quick/)
  assert.equal(await knowledgeInput(page).inputValue(), 'Draft reserved for Quick')
  assert.equal(await reply.count(), 1)
  await page.screenshot({ path: join(output, name + '-knowledge.png'), animations: 'disabled' })
  await button(drawer(page), 'General RUNOPS help').click()
  const beforeDownload = requests.length
  const [file] = await Promise.all([page.waitForEvent('download'), button(drawer(page), 'Download resource catalog').click()])
  assert.equal(file.suggestedFilename(), 'runops-resource-catalog-v1.1.json')
  assert.deepEqual(JSON.parse(await readFile(await file.path(), 'utf8')), catalog)
  assert.equal(requests.length, beforeDownload, 'catalog download adds no requests')
  await closeHelp(page)
  await details.waitFor()
  await button(details, 'Close dialog').click()

  await openHelp(page, width)
  await button(drawer(page), 'General RUNOPS help').click()
  await button(drawer(page), 'Open demonstration journey').click()
  const walkthrough = page.getByRole('dialog', { name: 'Demonstration journey', exact: true })
  await walkthrough.getByRole('button', { name: 'Open test agent' }).waitFor()
  assert.equal(await page.locator('#help-drawer[open]').count(), 0)
  await button(walkthrough, 'Close dialog').click()

  await visit(page, '/#/agents/missing-record', 'Record unavailable')
  await openHelp(page, width)
  assert.equal(await drawer(page).locator('.resource-card').count(), 4)
  await closeHelp(page)
  await button(page, 'Environment: Production').click()
  await button(page.getByRole('dialog', { name: 'Environment', exact: true }), 'Staging').click()
  await visit(page, '/#/connections', 'Connections')
  await page.locator('main button.tile').filter({ hasText: 'Amazon Quick' }).click()
  await button(details, 'Help & AWS resources').click()
  await button(drawer(page), 'Ask AWS Knowledge about Q').click()
  assert.equal(await knowledgeInput(page).inputValue(), '')
  assert.equal(await reply.count(), 0)
  await closeHelp(page)
  await button(details, 'Close dialog').click()
  await button(page, 'Operator account menu').filter({ visible: true }).click()
  await button(page.getByRole('dialog', { name: 'Operator account' }), 'Switch workspace').click()
  await button(page.getByRole('dialog', { name: 'Workspace', exact: true }), 'Reliability lab').click()
  await visit(page, '/#/connections', 'Connections')
  await page.locator('main button.tile').filter({ hasText: 'Amazon Quick' }).click()
  await button(details, 'Help & AWS resources').click()
  await button(drawer(page), 'Ask AWS Knowledge about Q').click()
  assert.equal(await knowledgeInput(page).inputValue(), '')
}

try {
  for (const [name, width, height] of sizes) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: width <= 700, hasTouch: width <= 700,
      reducedMotion: 'reduce', serviceWorkers: 'block', acceptDownloads: true })
    const requests = []
    const unexpected = []
    await page.route('**/*', route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin || request.method() !== 'GET' || url.search
        || !(/^\/assets\/[\w.-]+$/.test(url.pathname) || ['/', '/demo/incident', '/demo/incident/', '/version.json'].includes(url.pathname))) {
        unexpected.push(url.pathname)
        return route.abort()
      }
      requests.push(url.pathname)
      return route.continue()
    })
    page.on('pageerror', error => unexpected.push(error.message))
    page.on('console', message => { if (message.type() === 'error') unexpected.push(message.text()) })
    await visit(page, '/#/agents', 'Agent fleet')
    for (const theme of ['light', 'dark']) {
      if (theme === 'dark') {
        await button(page, 'Operator account menu').filter({ visible: true }).click()
        await button(page.getByRole('dialog', { name: 'Operator account' }), 'Dark appearance').click()
      }
      await openHelp(page, width)
      await geometry(page, width)
      await page.screenshot({ path: join(output, name + '-' + theme + '-help.png'), animations: 'disabled' })
      if (width > 700) {
        await button(drawer(page), 'Expand Help').click()
        assert.ok(Math.abs((await drawer(page).boundingBox()).width - Math.min(800, width)) <= 1)
        await button(drawer(page), 'Collapse Help').click()
      }
      await button(drawer(page), 'Minimize Help').click()
      await drawer(page).waitFor({ state: 'hidden' })
      await button(page, 'Resume Help').click()
      await drawer(page).waitFor()
      await page.keyboard.press('Escape')
      await drawer(page).waitFor({ state: 'hidden' })
      const opener = button(page, width <= 700 ? 'More' : 'Help & Resources')
      assert.equal(await opener.evaluate(element => document.activeElement === element), true)
    }
    await page.keyboard.press('?')
    await drawer(page).waitFor()
    await drawer(page).getByRole('tab', { name: 'Resources', exact: true }).focus()
    await page.keyboard.press('ArrowRight')
    await knowledgeInput(page).waitFor()
    if (width <= 700) {
      await knowledgeInput(page).focus()
      await page.setViewportSize({ width, height: height - 240 })
      await page.waitForFunction(() => document.querySelector('.knowledge-composer').getBoundingClientRect().bottom <= visualViewport.height + 2)
      await page.setViewportSize({ width, height })
    }
    await closeHelp(page)
    if (name === 'desktop' || name === 'mobile') await runJourney(page, width, name, requests)
    assert.deepEqual(unexpected, [])
    results.push({ name, viewport: [width, height], themes: ['light', 'dark'], learningJourney: name === 'desktop' || name === 'mobile', unexpectedRequests: 0 })
    console.log('Verified V1.1 Help at ' + name + ' ' + width + ' × ' + height)
    await page.close()
  }
  await writeFile(join(output, 'help-browser.json'), JSON.stringify(results, null, 2) + '\n')
} finally {
  await browser.close()
}
