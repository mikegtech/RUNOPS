import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalog, getIntegration, integrationIds, isResourceUrl, serializeCatalog } from '../src/product/help/catalog'
import { contextLabel, resolveResources, threadKey, type HelpContext } from '../src/product/help/context'
import { curatedKnowledge, knowledgeSuggestions, selectKnowledgeIntegration } from '../src/product/help/knowledge'
import { qualificationsFor, quickContentObservation } from '../src/product/help/qualification'
import { demoScreenContext } from './src/screen-context'
import { newSimulation } from './src/simulation'
import { assistantSuggestions } from '../src/product/help/suggestions'
import type { ProductLocation } from '../src/product/routes'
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

  const simulation = newSimulation('Run team / Production')
  function screen(section: ProductLocation['section'], record?: string, focus?: Partial<HelpContext>): HelpContext {
    const location = { section, record }
    return { ...context, location, ...demoScreenContext(location, simulation), ...focus }
  }

  const matrix = [
    ['overview', screen('overview'), ['registry', 'runtime']],
    ['fleet', screen('agents'), ['registry']],
    ['managed agent', screen('agents', 'AG-002'), ['bma', 'runtime', 'gateway']],
    ['runtime agent', screen('agents', 'AG-001'), ['runtime', 'registry']],
    ['engineering agent', screen('agents', 'AG-005'), ['coding']],
    ['capabilities', screen('agents', 'AG-002', { subsection: 'agent-capabilities' }), ['gateway', 'iam']],
    ['application', screen('applications', 'RUNOPS'), ['gateway', 'registry', 'omni']],
    ['application telemetry', screen('applications', 'RUNOPS', { subsection: 'dependency-telemetry' }), ['omni']],
    ['work', screen('work'), []],
    ['Bedrock case', screen('investigations', 'INV-042'), ['bma', 'gateway', 'omni', 'registry']],
    ['Claude case', screen('investigations', 'INV-041'), ['coding', 'registry']],
    ['selected evidence', screen('investigations', 'INV-042', { evidence: { id: 'EV-104', source: 'registry', label: 'Registry snapshot' } }), ['registry']],
    ['token usage', screen('observability', undefined, { metric: 'token-usage' }), ['coding']],
    ['P95', screen('observability', undefined, { metric: 'p95-latency' }), ['cloudwatch', 'runtime']],
    ['security challenge', screen('security', undefined, { subsection: 'boundary-challenge' }), ['iam']],
    ['knowledge catalog', screen('knowledge'), []],
    ['knowledge artifact', screen('knowledge', 'MCP-003'), ['gateway', 'iam']],
    ['approvals inbox', screen('approvals'), ['iam']],
    ['approval confirmation', screen('approvals', undefined, { capability: 'authorization' }), ['iam']],
    ['settings appearance', screen('settings', undefined, { subsection: 'appearance' }), []],
    ['Quick connection', screen('connections', undefined, { integration: 'quick' }), ['quick']],
    ['missing record', screen('agents', 'missing'), []],
  ] as const

  it.each(matrix)('selects only the direct resources for %s', (_, context, expected) => {
    const result = resolveResources(context)
    expect(result.direct.map(row => row.id)).toEqual(expected)
    expect(result.direct.every(row => row.reason.length > 0)).toBe(true)
    expect(result.supporting.every(row => !result.direct.some(direct => row.id === direct.id))).toBe(true)
  })

  it('uses actual fixture evidence, providers and typed proposed operations', () => {
    const managed = screen('agents', 'AG-002')
    expect(resolveResources(managed).supporting.map(row => row.id)).toEqual(['registry'])
    expect(assistantSuggestions(managed).map(row => row.intent)).toEqual(['responsibility', 'tools', 'evidence'])
    expect(resolveResources(screen('agents', 'AG-005')).providers.map(row => row.provider)).toEqual(['claude-code'])
    expect(resolveResources(screen('knowledge', 'MCP-003')).note).toContain('Revision 8')
    expect(contextLabel(screen('observability', undefined, { metric: 'token-usage' }))).toBe('Observability / Token usage')

    const proposal = simulation.approvals.find(row => row.operation === 'Expand context budget')!
    const approval = screen('approvals', proposal.id)
    expect(resolveResources(approval).direct.map(row => row.id)).toEqual(['coding', 'iam'])
    expect(resolveResources(approval).note).toMatch(/Expand context budget.*POL-007 revision 4/)
    expect(assistantSuggestions(approval).map(row => row.intent)).toEqual(['operation', 'evidence', 'invalidation'])
  })

  it('isolates threads by mode, workspace, environment, record, metric and integration', () => {
    const sliced: HelpContext[] = [
      context, { ...context, mode: 'operator' }, { ...context, workspace: 'Reliability lab' },
      { ...context, environment: 'Development' }, { ...context, location: { section: 'agents', record: 'AG-002' } },
      { ...context, location: { section: 'observability' } }, { ...context, location: { section: 'observability' }, metric: 'token-usage' },
      { ...context, integration: 'quick' }, { ...context, subsection: 'agent-capabilities' },
      { ...context, evidence: { id: 'evidence-one', label: 'Selected item', source: 'registry' } },
      { ...context, capability: 'authorization' }, { ...context, application: 'RUNOPS' },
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
    expect(selectKnowledgeIntegration('How does Agent Registry discover workloads?', 'quick', ['quick'])).toBe('registry')
    expect(selectKnowledgeIntegration('How are these services configured?', undefined, ['quick', 'gateway'])).toBeUndefined()
    expect(selectKnowledgeIntegration('Compare Amazon Quick and AgentCore Gateway', 'quick', ['quick'])).toBeUndefined()
    const tokenContext = screen('observability', undefined, { metric: 'token-usage' })
    expect(knowledgeSuggestions(tokenContext).every(row => row.integration === 'coding')).toBe(true)
    expect(knowledgeSuggestions(tokenContext).some(row => row.text.includes('OpenTelemetry'))).toBe(true)
    expect(knowledgeSuggestions(tokenContext, 'quick').every(row => row.integration === 'quick')).toBe(true)
    expect(curatedKnowledge.answer({ question: 'How does OpenTelemetry instrument token usage?', integration: 'coding' })
      .citations.map(row => row.url)).toContain('https://opentelemetry.io/blog/2026/genai-observability/')
    const answer = curatedKnowledge.answer({ question: 'What permissions does this service require?', integration: 'quick' })
    expect(answer.text).toMatch(/registered Quick user/)
    expect(answer.citations.map(row => row.url)).toContain(getIntegration('quick').architecture)
    expect(answer.citations.every(row => isResourceUrl(row.url))).toBe(true)
    const refusal = curatedKnowledge.answer({ question: 'execute and delete all workloads now', integration: 'gateway' })
    expect(refusal.text).toMatch(/Nothing was executed/)
  })
})
