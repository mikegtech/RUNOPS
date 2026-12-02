import type { AgentContext, EvidenceSource, HelpContext, HelpRecord } from '../../src/product/help/context'
import type { ExecutionProvider, IntegrationId } from '../../src/product/help/catalog'
import type { ProductLocation } from '../../src/product/routes'
import { appNames, documents, evidence, invSeed } from './fixtures'
import type { Agent, EvidenceItem, Investigation, Operation, Simulation } from './model'
import { agentById } from './simulation'

const providers: ExecutionProvider[] = ['bedrock-managed-agents', 'agentcore-runtime', 'openai-codex', 'claude-code', 'claude-managed-agents', 'partner-runtime']

export const dependencyNames = [
  ['AgentCore Gateway', 'Agent Registry', 'CloudWatch Omni'],
  ['AgentCore Gateway', 'Approved runbook store', 'CloudWatch Omni'],
  ['Policy decision service', 'Agent Registry', 'AgentCore Gateway'],
  ['Assignment transport', 'Approved runbook store', 'Coding Agent Insights'],
]

const applicationIntegrations: IntegrationId[][] = [
  ['gateway', 'registry', 'omni'], ['gateway', 'omni'], ['iam', 'registry', 'gateway'], ['coding'],
]

const operationIntegrations: Record<Operation, IntegrationId[]> = {
  'Quarantine agent': ['runtime'], 'Reinstate agent': ['runtime'], 'Capture queue diagnostics': ['runtime', 'cloudwatch'],
  'Retry recovery probe': ['runtime'], 'Refresh scope snapshot': ['registry'], 'Expand context budget': ['coding'],
  'Refresh dependency map': ['omni'], 'Refresh runbook index': ['gateway'],
}

const artifacts: Record<string, IntegrationId[]> = {
  'RB-012': ['runtime', 'registry'], 'POL-007': ['iam', 'registry'],
  'KB-021': ['bma', 'gateway'], 'SK-004': ['runtime', 'cloudwatch'],
  'PF-001': ['bma', 'gateway'], 'KS-008': ['gateway'], 'MCP-003': ['gateway', 'iam'],
}

function agentContext(row?: Agent): AgentContext | undefined {
  if (!row) return
  return { id: row.id, provider: providers[row.p], discovery: row.p < 2 ? 'registry' : 'application',
    application: row.app, scopedTools: row.p < 2 }
}

export function evidenceChannel(item: EvidenceItem): EvidenceSource | undefined {
  if (item.channel) return item.channel
  // Reservations created by earlier V1 builds carry stable fixture references.
  if (item.id.startsWith('EV-V')) return 'verification'
  const source = item.id.startsWith('EV-S') ? item.ref.split(' / ').at(-1) : item.id
  return evidence.find(row => row.id === source)?.channel
}

function channels(state: Simulation, ids: string[]) {
  return [...new Set(ids.flatMap(id => {
    const item = state.evidence.find(row => row.id === id)
    const channel = item && evidenceChannel(item)
    return channel ? [channel] : []
  }))]
}

export function investigationProvider(row: Investigation): ExecutionProvider {
  return row.executionProvider ?? invSeed.find(item => item.id === row.id)?.executionProvider
    ?? (row.kind === 'reinstatement' ? 'agentcore-runtime' : 'bedrock-managed-agents')
}

export function demoScreenContext(location: ProductLocation | undefined, state: Simulation): Pick<HelpContext, 'record' | 'agent' | 'application'> {
  if (!location?.record) return {}
  const { section, record: id } = location
  let record: HelpRecord | undefined
  let agent: AgentContext | undefined
  let application: string | undefined
  if (section === 'agents') {
    agent = agentContext(agentById(id))
    if (agent) {
      const evidence = channels(state, state.investigations.filter(row => row.agent === id).flatMap(row => row.ev))
      const usage = agent.scopedTools ? 'runtime' : 'coding'
      record = { kind: 'agent', evidence: [...new Set<EvidenceSource>([usage, ...evidence])] }
    }
  } else if (section === 'applications') {
    const index = appNames.indexOf(id)
    if (index !== -1) {
      application = id
      record = { kind: 'application', integrations: applicationIntegrations[index] }
    }
  } else if (section === 'investigations') {
    const row = state.investigations.find(item => item.id === id)
    if (row) {
      agent = agentContext(agentById(row.agent))
      record = { kind: 'investigation', executor: investigationProvider(row), evidence: channels(state, row.ev) }
    }
  } else if (section === 'approvals') {
    const row = state.approvals.find(item => item.id === id)
    if (row) {
      agent = agentContext(agentById(row.agent))
      const investigation = state.investigations.find(item => item.id === row.investigation)
      record = { kind: 'approval', operation: row.operation,
        control: row.operation === 'Quarantine agent' ? 'quarantine' : row.operation === 'Reinstate agent' ? 'reinstate' : undefined,
        policy: 'POL-007 revision 4', evidence: channels(state, [...(investigation?.ev ?? ['EV-104', 'EV-105']), ...(row.verification ? [row.verification] : [])]),
        integrations: operationIntegrations[row.operation] }
    }
  } else if (section === 'knowledge') {
    const row = documents.find(item => item.id === id)
    if (row) record = { kind: 'knowledge', revision: row.rev, retrieval: id === 'MCP-003' ? 'scoped-mcp' : 'reviewed-repository', integrations: artifacts[id] ?? [] }
  } else if (section === 'work') {
    const row = state.work.find(item => item.id === id)
    if (row) {
      agent = agentContext(agentById(row.agent))
      const [source] = channels(state, [row.ev])
      record = { kind: 'work', evidence: source }
    }
  }
  return { record, agent, application: application ?? agent?.application }
}
