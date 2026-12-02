import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalog, getIntegration, integrationIds, isResourceUrl, serializeCatalog } from '../src/product/help/catalog'
import { contextLabel, resolveResources, threadKey, type HelpContext } from '../src/product/help/context'
import { curatedKnowledge, selectKnowledgeIntegration } from '../src/product/help/knowledge'
import { qualificationsFor, quickContentObservation } from '../src/product/help/qualification'
import { destinations } from '../src/product/routes'

const context: HelpContext = { mode: 'showcase', workspace: 'Run team', environment: 'Production', location: { section: 'agents' } }

describe('shared V1.1 learning catalog', () => {
  it('preserves the approved artifact and serializes the canonical catalog without reformatting its meaning', () => {
    const source = readFileSync(new URL('../../../docs/design/prototypes/RUNOPS-Enterprise-Agent-Operations-V1.1.html', import.meta.url))
    expect(createHash('sha256').update(source).digest('hex')).toBe('70c9f24ef104859303a7546a7ee68b63f13a059d9bc5dc1a657b5e64cb984407')
    expect(JSON.parse(serializeCatalog())).toEqual(catalog)
    expect(catalog.schemaVersion).toBe(1)
    expect(catalog.version).toBe('1.1')
    expect(catalog.reviewDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(catalog.repositoryRevision).toMatch(/^[0-9a-f]{40}$/)
    expect(catalog.integrations.map(row => row.id).sort()).toEqual([...integrationIds].sort())
    const records = [...catalog.integrations.flatMap(row => row.resources), ...catalog.providerResources]
    expect(new Set(records.map(row => row.id)).size).toBe(records.length)
    expect(records.every(row => /^[a-z][a-z0-9-]+$/.test(row.id) && row.title && row.category && isResourceUrl(row.url))).toBe(true)
    expect(Object.values(catalog.references).every(isResourceUrl)).toBe(true)
    for (const entry of catalog.integrations) {
      expect(entry.guidance.steps.length).toBeGreaterThan(0)
      expect(entry.guidance.check).toBeTruthy()
      expect(entry.resourceTypes.length).toBeGreaterThan(0)
      expect(isResourceUrl(entry.architecture)).toBe(true)
      expect(entry.workspaces.every(scope => destinations.some(([id]) => id === scope))).toBe(true)
      if (entry.consoleUrl) expect(isResourceUrl(entry.consoleUrl)).toBe(true)
    }
  })

  it('rejects executable, credential-bearing, untrusted and arbitrary console links', () => {
    for (const url of ['javascript:alert(1)', 'http://docs.aws.amazon.com/', 'https://docs.aws.amazon.com.evil.example/a',
      'https://user:secret@docs.aws.amazon.com/', 'https://console.aws.amazon.com/iam/', 'https://github.com/other/repo',
      'https://console.aws.amazon.com/cloudwatch/?token=unsafe', 'https://docs.aws.amazon.com:9000/']) {
      expect(isResourceUrl(url)).toBe(false)
    }
  })

  it('resolves selected record provider, token usage, service and unsupported records structurally', () => {
    expect(resolveResources(context).integrations).toEqual(['bma', 'runtime', 'registry', 'coding'])
    const selected = { ...context, location: { section: 'agents' as const, record: 'opaque-agent' }, recordName: 'Arbitrary current label' }
    expect(resolveResources({ ...selected, record: { type: 'managed-agent', provider: 'bedrock-managed-agents' } }).integrations).toEqual(['bma', 'runtime', 'gateway'])
    expect(resolveResources({ ...selected, record: { type: 'runtime-agent', provider: 'agentcore-runtime' } }).integrations).toEqual(['runtime', 'registry', 'gateway'])
    for (const provider of ['openai-codex', 'claude-code'] as const) {
      const resolved = resolveResources({ ...selected, record: { type: 'engineering-session', provider } })
      expect(resolved.integrations).toEqual(['coding'])
      expect(resolved.providers.map(row => row.provider)).toEqual([provider])
    }
    const unknown = resolveResources({ ...selected, record: { type: 'agent' } })
    expect(unknown.providers).toEqual([])
    expect(unknown.integrations).toEqual(['identity', 'gateway'])
    expect(resolveResources(selected).integrations).toEqual(resolveResources(context).integrations)
    const tokens: HelpContext = { ...context, location: { section: 'observability' }, metric: 'token-usage' }
    expect(contextLabel(tokens)).toBe('Observability / Token usage')
    expect(resolveResources(tokens).integrations).toEqual(['coding', 'omni'])
    expect(resolveResources({ ...context, location: { section: 'connections' }, integration: 'quick' }).integrations).toEqual(['quick'])
    expect(resolveResources({ ...context, location: { section: 'approvals' } }).integrations).toEqual(['registry', 'iam', 'gateway'])
  })

  it('isolates threads by mode, workspace, environment, record, metric and integration', () => {
    const sliced: HelpContext[] = [
      context, { ...context, mode: 'operator' }, { ...context, workspace: 'Reliability lab' },
      { ...context, environment: 'Development' }, { ...context, location: { section: 'agents', record: 'AG-002' } },
      { ...context, location: { section: 'observability' } }, { ...context, location: { section: 'observability' }, metric: 'token-usage' },
      { ...context, integration: 'quick' },
    ]
    expect(new Set(sliced.map(value => threadKey(value))).size).toBe(sliced.length)
    expect(threadKey(context, 'quick')).not.toBe(threadKey(context, 'bma'))
  })

  it('renders separately scoped qualification facts and keeps owner-session observations out of the public model', () => {
    const observed = quickContentObservation('2026-12-02T16:00:00Z')
    const records = qualificationsFor('quick', 'showcase', [observed])
    expect(records.map(row => row.state)).toEqual(['Simulated demonstration', 'Recorded evidence', 'Integration unavailable', 'Recorded evidence', 'Recorded evidence'])
    expect(records.every(row => row.capability && row.scope && row.observedOn && row.source.label)).toBe(true)
    expect(qualificationsFor('registry', 'showcase').find(row => row.id === 'registry-canary-draft')?.summary).toContain('DRAFT')
    expect(qualificationsFor('registry', 'showcase').find(row => row.id === 'registry-controls')?.state).toBe('Integration unavailable')
    expect(integrationIds.flatMap(id => qualificationsFor(id, 'showcase')).every(row => !row.source.url || isResourceUrl(row.source.url))).toBe(true)
    expect(qualificationsFor('quick', 'operator', [observed])[0]).toEqual(observed)
    expect(qualificationsFor('omni', 'showcase')[0].state).toBe('Integration unavailable')
    expect(qualificationsFor('continuum', 'operator')[0].state).toBe('Preview access pending')
  })

  it('uses an explicit service scope for a curated answer with vetted citations and no execution', () => {
    expect(selectKnowledgeIntegration('MCP permissions', 'quick', ['gateway'])).toBe('quick')
    const answer = curatedKnowledge.answer({ question: 'What permissions does this service require?', integration: 'quick' })
    expect(answer.text).toMatch(/registered Quick user/)
    expect(answer.citations.map(row => row.url)).toContain(getIntegration('quick').architecture)
    expect(answer.citations.every(row => isResourceUrl(row.url))).toBe(true)
    const refusal = curatedKnowledge.answer({ question: 'execute and delete all workloads now', integration: 'gateway' })
    expect(refusal.text).toMatch(/Nothing was executed/)
  })
})
