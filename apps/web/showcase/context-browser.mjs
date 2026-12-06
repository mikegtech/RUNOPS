import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'

const [origin = 'http://127.0.0.1:4361', output = '/tmp/runops-v111-context'] = process.argv.slice(2)
await mkdir(output, { recursive: true })
const browser = await chromium.launch(process.env.SHOWCASE_CHROME_PATH ? { executablePath: process.env.SHOWCASE_CHROME_PATH } : {})
const button = (host, name) => host.getByRole('button', { name, exact: true })
const help = page => page.getByRole('dialog', { name: 'Help & Resources', exact: true })
const assistant = page => page.getByRole('dialog', { name: 'RUNOPS Assistant', exact: true })
const link = (page, name) => page.getByRole('link', { name, exact: true }).filter({ visible: true })

async function visit(page, path, title) {
  await page.goto(origin + path)
  await page.getByRole('heading', { name: title, exact: true, level: 1 }).waitFor()
}

async function open(page, mobile) {
  if (mobile) {
    await button(page, 'More').click()
    await button(page.getByRole('dialog', { name: 'Workspaces' }), 'Help & Resources').click()
  } else await button(page, 'Help & Resources').click()
  await help(page).waitFor()
}

async function close(page) {
  await button(help(page), 'Close Help').click()
  await help(page).waitFor({ state: 'hidden' })
}

async function resources(page, expected, label) {
  assert.match(await help(page).locator('.help-context').innerText(), label)
  assert.deepEqual(await help(page).locator('.resource-card:visible h4').allTextContents(), expected)
}

async function caseRows(page, returnHeading) {
  const previous = await page.evaluate(() => location.hash)
  await page.evaluate(() => { location.hash = '/investigations' })
  await page.getByRole('heading', { name: 'Investigations', exact: true, level: 1 }).waitFor()
  await page.getByRole('combobox', { name: 'Investigation status' }).selectOption('All investigations')
  const rows = await page.locator('main .desktoplist tbody tr:visible, main .mobilelist .recordrow:visible').allTextContents()
  assert.ok(rows.length > 0)
  await page.evaluate(hash => { location.hash = hash }, previous)
  await page.getByRole('heading', { name: returnHeading, exact: true, level: 1 }).waitFor()
  return rows
}

try {
  for (const [name, width, height] of [['desktop', 1440, 900], ['mobile', 390, 844]]) {
    const mobile = width < 700
    const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' })
    const unexpected = []
    await page.route('**/*', route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin || request.method() !== 'GET' || !(/^\/assets\/[\w.-]+$/.test(url.pathname)
        || ['/', '/demo/incident', '/version.json'].includes(url.pathname))) {
        unexpected.push(url.pathname)
        return route.abort()
      }
      return route.continue()
    })
    page.on('pageerror', error => unexpected.push(error.message))
    await visit(page, '/#/agents', 'Agent fleet')
    const original = await caseRows(page, 'Agent fleet')
    await open(page, mobile)
    await resources(page, ['Agent Registry'], /Agent Fleet/)
    await help(page).getByText(/engineering sessions have separate inventory provenance/).waitFor()
    await page.screenshot({ path: join(output, name + '-fleet.png'), animations: 'disabled' })
    await button(help(page), 'Operational assistant').click()
    await button(assistant(page), 'How were these agents discovered?').click()
    await assistant(page).getByText(/Engineering sessions are associated by the application/).waitFor()
    const composer = assistant(page).getByRole('textbox', { name: 'Message the RUNOPS Assistant' })
    await composer.fill('How would I investigate a runtime failure?')
    await button(assistant(page), 'Send message').click()
    assert.equal(await assistant(page).getByText(/completed a Bedrock Managed Agents session/).count(), 0)
    await composer.fill('Request an investigation')
    await button(assistant(page), 'Send message').click()
    await assistant(page).getByText(/Select the agent or active managed investigation/).waitFor()
    await button(assistant(page), 'Close assistant').click()
    assert.deepEqual(await caseRows(page, 'Agent fleet'), original, 'explanation or unscoped request changed the case history')

    await visit(page, '/#/agents/AG-002', 'RUNOPS Supervisor')
    await open(page, mobile)
    await resources(page, ['Bedrock Managed Agents', 'AgentCore Runtime', 'AgentCore Gateway'], /RUNOPS Supervisor/)
    assert.equal(await help(page).locator('details').filter({ hasText: 'Supporting integrations' }).getAttribute('open'), null)
    await page.screenshot({ path: join(output, name + '-supervisor.png'), animations: 'disabled' })
    await close(page)
    await button(page, 'Capabilities & policies').click()
    await open(page, mobile)
    await resources(page, ['AgentCore Gateway', 'AWS Identity and Access Management'], /Capabilities & policies/)
    await button(help(page), 'Operational assistant').click()
    await button(assistant(page), 'Which tools can it invoke?').click()
    await assistant(page).getByText(/read-only Registry, runtime signals and runbook tools/).waitFor()
    await button(assistant(page), 'Help & AWS resources').click()
    await resources(page, ['AgentCore Gateway', 'AWS Identity and Access Management'], /Capabilities & policies/)
    await close(page)

    await visit(page, '/#/agents/AG-001', 'RUNOPS Test Agent')
    await open(page, mobile)
    await resources(page, ['AgentCore Runtime', 'Agent Registry'], /RUNOPS Test Agent/)
    await page.goBack()
    await resources(page, ['Bedrock Managed Agents', 'AgentCore Runtime', 'AgentCore Gateway'], /RUNOPS Supervisor/)
    await page.goForward()
    await resources(page, ['AgentCore Runtime', 'Agent Registry'], /RUNOPS Test Agent/)
    await close(page)

    await visit(page, '/#/observability', 'Observability')
    const signal = page.getByRole('combobox', { name: 'Signal' })
    await signal.selectOption('token-usage')
    await open(page, mobile)
    await resources(page, ['Coding Agent Insights'], /Token usage/)
    await help(page).getByRole('link', { name: /OpenTelemetry token instrumentation/ }).waitFor()
    await page.screenshot({ path: join(output, name + '-tokens.png'), animations: 'disabled' })
    await button(help(page), 'Operational assistant').click()
    await button(assistant(page), 'Which engineering sessions contributed to this usage?').click()
    await assistant(page).getByText(/18,400 tokens against a 12,000-token baseline/).waitFor()
    await button(assistant(page), 'Help & AWS resources').click()
    await resources(page, ['Coding Agent Insights'], /Token usage/)
    await button(help(page), 'Minimize Help').click()
    await signal.selectOption('p95-latency')
    await button(page, 'Resume Help').click()
    await resources(page, ['Amazon CloudWatch', 'AgentCore Runtime'], /P95 latency/)
    await page.screenshot({ path: join(output, name + '-latency.png'), animations: 'disabled' })
    await help(page).getByRole('tab', { name: 'Ask AWS Knowledge' }).click()
    const knowledge = help(page).getByRole('textbox', { name: 'Ask AWS Knowledge' })
    await knowledge.fill('How do I configure this?')
    await button(help(page), 'Send knowledge question').click()
    await help(page).getByText(/Which integration should I focus on/).waitFor()
    assert.equal(await help(page).locator('.knowledge-citations').count(), 0)
    await button(help(page), 'What does P95 mean in CloudWatch?').click()
    await help(page).getByRole('link', { name: /CloudWatch percentiles/ }).waitFor()
    assert.equal(await help(page).getByRole('button', { name: /BMA sessions|Agent Registry discover/ }).count(), 0)
    await close(page)

    await visit(page, '/demo/incident', 'Runtime probe failures')
    const beforeCase = await caseRows(page, 'Runtime probe failures')
    await button(page, 'Ask assistant').click()
    await composer.fill('Summarize this investigation')
    await button(assistant(page), 'Send message').click()
    await assistant(page).getByText(/Runtime probe failures uses Bedrock Managed Agents/).waitFor()
    await button(assistant(page), 'Close assistant').click()
    assert.deepEqual(await caseRows(page, 'Runtime probe failures'), beforeCase, 'summarizing a case changed the case history')
    await page.getByRole('button', { name: /Registry snapshot/ }).click()
    await button(page.getByRole('dialog', { name: 'Registry snapshot', exact: true }), 'Help with this record').click()
    await resources(page, ['Agent Registry'], /Registry snapshot/)
    await close(page)
    await button(page.getByRole('dialog', { name: 'Registry snapshot', exact: true }), 'Close dialog').click()

    await visit(page, '/#/approvals/APR-114', 'Expand context budget')
    await open(page, mobile)
    await resources(page, ['Coding Agent Insights', 'AWS Identity and Access Management'], /Expand context budget/)
    await help(page).getByText(/POL-007 revision 4/).waitFor()
    await button(help(page), 'Operational assistant').click()
    await button(assistant(page), 'What invalidates this authorization?').click()
    await assistant(page).getByText(/requires a new decision/).waitFor()
    await button(assistant(page), 'Close assistant').click()

    await visit(page, '/#/knowledge/MCP-003', 'Runtime read capabilities')
    await open(page, mobile)
    await resources(page, ['AgentCore Gateway', 'AWS Identity and Access Management'], /Runtime read capabilities/)
    await help(page).getByText(/Revision 8.*scoped MCP/).waitFor()
    await close(page)

    await visit(page, '/#/connections', 'Connections')
    await page.locator('main button.tile').filter({ hasText: 'Amazon Quick' }).click()
    const quick = page.getByRole('dialog', { name: 'Amazon Quick', exact: true })
    await button(quick, 'Help & AWS resources').click()
    await help(page).getByRole('heading', { name: 'Amazon Quick', exact: true }).waitFor()
    await help(page).getByRole('link', { name: /Quick MCP OAuth authentication/ }).waitFor()
    await help(page).getByRole('tab', { name: 'Ask AWS Knowledge' }).click()
    await knowledge.fill('How does Agent Registry discover workloads?')
    await button(help(page), 'Send knowledge question').click()
    await help(page).getByText('Answer context changed from Amazon Quick to Agent Registry.', { exact: true }).waitFor()
    assert.match(await help(page).locator('.knowledge-scope').innerText(), /Amazon Quick/)
    assert.equal(await help(page).locator('.knowledge-citations a').filter({ hasText: /Quick/ }).count(), 0)
    await close(page)
    await button(quick, 'Close dialog').click()

    await visit(page, '/#/settings', 'Settings')
    await page.getByRole('button', { name: /Appearance Current theme/ }).click()
    await button(page.getByRole('dialog', { name: 'Appearance', exact: true }), 'Help with appearance').click()
    await resources(page, [], /Settings \/ Appearance/)
    await help(page).getByText(/Choose a light or dark appearance/).waitFor()
    await button(help(page), 'Browse all integrations').click()
    await page.getByRole('heading', { name: 'Connections', exact: true, level: 1 }).waitFor()
    assert.equal(await help(page).count(), 0)
    assert.deepEqual(unexpected, [])
    await page.close()
    console.log('Verified contextual resources and suggestions at ' + width + 'px.')
  }
} finally {
  await browser.close()
}
