import { catalog, getIntegration, type ExecutionProvider, type IntegrationId } from './catalog'
import { destinationName, type Destination, type ProductLocation, type ProductMode } from '../routes'

export const metrics = {
  'execution-success': 'Execution success', 'session-activity': 'Session activity', 'error-rate': 'Error rate',
  'p95-latency': 'P95 latency', 'token-usage': 'Token usage', 'tool-invocations': 'Tool invocations',
  'evaluation-outcomes': 'Evaluation outcomes',
} as const
export type ObservabilityMetric = keyof typeof metrics

export const subsectionNames = {
  'agent-operations': 'Operations', 'agent-capabilities': 'Capabilities & policies', 'agent-evidence': 'Evidence & usage',
  'boundary-challenge': 'Boundary challenge', 'dependency-telemetry': 'Observed telemetry', appearance: 'Appearance',
} as const
export type Subsection = keyof typeof subsectionNames
export type EvidenceSource = 'registry' | 'cloudwatch' | 'omni' | 'gateway' | 'bma' | 'runtime' | 'coding' | 'knowledge' | 'verification' | 'recovery'
export type Capability = 'scoped-mcp' | 'authorization' | 'verification'

export interface AgentContext {
  id: string
  provider?: ExecutionProvider
  discovery?: 'registry' | 'application'
  application?: string
  scopedTools?: boolean
}

export type HelpRecord =
  | { kind: 'agent'; evidence?: EvidenceSource[] }
  | { kind: 'application'; integrations: IntegrationId[] }
  | { kind: 'investigation'; executor?: ExecutionProvider; evidence: EvidenceSource[] }
  | { kind: 'approval'; operation: string; control?: 'quarantine' | 'reinstate'; policy: string; evidence: EvidenceSource[]; integrations: IntegrationId[] }
  | { kind: 'knowledge'; revision?: string; retrieval: 'scoped-mcp' | 'reviewed-repository'; integrations: IntegrationId[] }
  | { kind: 'work'; evidence?: EvidenceSource }

export interface ContextFocus {
  subsection?: Subsection
  evidence?: { id: string; source: EvidenceSource; label: string }
  integration?: IntegrationId
  capability?: Capability
}

// The operator adapter builds this only from already-authorized view data.
export interface HelpContext extends ContextFocus {
  mode: ProductMode
  workspace: string
  environment: string
  location: ProductLocation
  recordName?: string
  record?: HelpRecord
  agent?: AgentContext
  application?: string
  metric?: ObservabilityMetric
}

export const providerNames: Record<ExecutionProvider, string> = {
  'bedrock-managed-agents': 'Bedrock Managed Agents', 'agentcore-runtime': 'AgentCore Runtime', 'openai-codex': 'OpenAI Codex',
  'claude-code': 'Claude Code', 'claude-managed-agents': 'Claude Managed Agents', 'partner-runtime': 'Partner runtime',
}

export function contextLabel(context: HelpContext) {
  const { location, integration, metric, recordName, subsection, evidence } = context
  if (subsection === 'appearance') return 'Settings / Appearance'
  const base = location.section === 'agents' ? 'Agent Fleet' : destinationName(location.section)
  return [base, integration ? getIntegration(integration).name : recordName,
    evidence?.label ?? (subsection ? subsectionNames[subsection] : metric ? metrics[metric] : undefined)].filter(Boolean).join(' / ')
}

type Match = { id: IntegrationId; reason: string }
type Scope = { direct: Match[]; supporting?: Match[]; note?: string }
const match = (id: IntegrationId, reason: string): Match => ({ id, reason })
const registry = match('registry', 'Use discovery lineage to check the registered workload, owner and eligibility.')
const bma = match('bma', 'Review how the managed execution provider binds an investigation to a session.')
const runtime = match('runtime', 'Review the runtime endpoint, health probe and execution measurements.')
const gateway = match('gateway', 'Review the read-only MCP tools and the scope of each invocation.')
const iam = match('iam', 'Check the identity and permissions required for this operation separately from human approval.')
const cloudwatch = match('cloudwatch', 'Compare CloudWatch statistics with the matching runtime, time window and dimensions.')
const coding = match('coding', 'Use the token histogram and session dimensions to attribute engineering usage.')
const verification = match('registry', 'Compare the resulting Registry observation with the exact approved target and revision.')
const sourceMatches: Record<EvidenceSource, Match[]> = {
  registry: [registry], cloudwatch: [cloudwatch], omni: [match('omni', 'This record contains a trace or application-map observation.')],
  gateway: [gateway], bma: [bma], runtime: [runtime], coding: [coding], knowledge: [match('gateway', 'The scoped knowledge tool retrieves the approved artifact revision.')],
  verification: [iam], recovery: [],
}

const signals: Record<ObservabilityMetric, Scope> = {
  'token-usage': { direct: [coding], note: 'Compare the same task class and session. OpenTelemetry token histograms separate input and output.' },
  'p95-latency': { direct: [cloudwatch, runtime], note: 'P95 describes the upper tail of the measured request durations for the selected interval.' },
  'execution-success': { direct: [cloudwatch, runtime] },
  'session-activity': { direct: [runtime], supporting: [bma] },
  'error-rate': { direct: [cloudwatch, runtime] },
  'tool-invocations': { direct: [gateway] },
  'evaluation-outcomes': { direct: [], note: 'Evaluation outcomes come from the RUNOPS application ledger.' },
}

const workspaceScopes: Partial<Record<Destination, Scope>> = {
  overview: { direct: [registry, runtime], supporting: [bma] },
  agents: { direct: [registry], note: 'Registry lineage identifies AWS-discovered agents. Application-associated engineering sessions have separate inventory provenance.' },
  investigations: { direct: [bma, gateway], note: 'Select an investigation to see the execution provider and evidence recorded for that case.' },
  observability: signals['execution-success'],
  security: { direct: [iam], supporting: [registry] },
  approvals: { direct: [iam], note: 'Select a proposal to see the exact operation, applicable policy and independent verification.' },
  knowledge: { direct: [], note: 'Select a knowledge artifact to see its revision, retrieval and applicable capabilities.' },
  connections: { direct: [], note: 'Open a connection to inspect its setup and qualification.' },
  assistant: { direct: [match('quick', 'Quick supplies the operational assistant interface and owns native chat history.')] },
}

const executorMatches: Partial<Record<ExecutionProvider, Match[]>> = {
  'bedrock-managed-agents': [bma, gateway], 'agentcore-runtime': [runtime],
  'openai-codex': [coding], 'claude-code': [coding],
}

function operationScope(record: Extract<HelpRecord, { kind: 'approval' }>): Scope {
  return {
    direct: [...(record.control ? [verification] : []), ...record.integrations.map(id => match(id, 'This provider supplies the capability named in the proposal.')), iam],
    supporting: record.evidence.flatMap(source => sourceMatches[source]),
    note: `${record.operation} is evaluated under ${record.policy}. A human decision binds the exact target, scope, revision and expiry.`,
  }
}

function narrowScope(context: HelpContext): Scope {
  const { record, agent, subsection, integration, evidence, capability, location, metric } = context
  if (integration) return { direct: [match(integration, 'This is the integration selected for documentation and qualification.')]}
  if (capability === 'scoped-mcp') return { direct: [gateway, iam] }
  if (capability === 'authorization') return record?.kind === 'approval' ? operationScope(record) : { direct: [iam] }
  if (capability === 'verification') return { direct: record?.kind === 'approval' && record.control ? [verification, iam] : [iam] }
  if (evidence) return { direct: sourceMatches[evidence.source], note: 'Review how this evidence was collected and tied to the current record.' }
  if (subsection === 'appearance') return { direct: [], note: 'Choose a light or dark appearance for this browser. Appearance changes do not affect AWS settings or workspace access.' }
  if (record?.kind === 'agent') {
    if (subsection === 'agent-capabilities') return agent?.scopedTools
      ? { direct: [gateway, iam], note: 'The selected agent’s modeled MCP catalog limits reads to the bound Registry, runtime and runbook sources.' }
      : { direct: [], note: 'No scoped AWS MCP catalog is associated with this execution provider.' }
    if (subsection === 'agent-evidence') return { direct: (record.evidence ?? []).flatMap(source => sourceMatches[source]),
      note: 'Resources follow the evidence and usage channels associated with this agent.' }
    if (agent?.provider === 'bedrock-managed-agents') return { direct: [bma, runtime, ...(agent.scopedTools ? [gateway] : [])], supporting: [registry] }
    if (agent?.provider === 'agentcore-runtime') return { direct: [runtime, ...(agent.discovery === 'registry' ? [registry] : [])] }
    if (agent?.provider === 'openai-codex' || agent?.provider === 'claude-code') return { direct: [coding] }
    return { direct: [], note: 'This agent has no mapped AWS integration in the current view.' }
  }
  if (record?.kind === 'investigation') return {
    direct: [...(record.executor ? executorMatches[record.executor] ?? [] : []), ...record.evidence.flatMap(source => sourceMatches[source])],
    note: 'The execution provider and the recorded evidence sources determine which documentation applies. Verify each receipt against its original scope.',
  }
  if (record?.kind === 'approval') return operationScope(record)
  if (record?.kind === 'knowledge') return {
    direct: record.integrations.map(id => match(id, 'The selected artifact documents or supplies this capability.')),
    note: `Revision ${record.revision ?? 'unavailable'}. Retrieval: ${record.retrieval === 'scoped-mcp' ? 'scoped MCP read of an approved artifact' : 'reviewed application repository'}.`,
  }
  if (record?.kind === 'application') return {
    direct: (subsection === 'dependency-telemetry' ? record.integrations.filter(id => id === 'omni' || id === 'coding') : record.integrations)
      .map(id => match(id, subsection === 'dependency-telemetry' ? 'This is the application’s telemetry relationship.' : 'This is a relationship declared for the selected application.')),
  }
  if (record?.kind === 'work') return { direct: record.evidence ? sourceMatches[record.evidence] : [], note: 'Resources follow the selected assignment’s evidence.' }
  if (subsection === 'boundary-challenge') return { direct: [iam], note: 'The independent decision checks the requested operation before any provider invocation.' }
  if (location.section === 'observability' && metric) return signals[metric]
  return location.record ? { direct: [], note: 'This record is unavailable in the current workspace.' } : workspaceScopes[location.section] ?? { direct: [] }
}

export function resolveResources(context: HelpContext) {
  const screen = catalog.screens[context.subsection === 'appearance' ? 'settings' : context.location.section] ?? catalog.screens.overview
  const scope = narrowScope(context)
  const unique = (items: Match[]) => [...new Map(items.map(item => [item.id, item])).values()]
  const direct = unique(scope.direct)
  const supporting = unique(scope.supporting ?? []).filter(item => !direct.some(primary => primary.id === item.id))
  const providers = !context.integration && !context.evidence && context.record?.kind === 'agent' && context.subsection !== 'agent-capabilities'
    ? catalog.providerResources.filter(resource => resource.provider === context.agent?.provider) : []
  return { screen, direct, supporting, providers, note: scope.note }
}

export function threadKey(context: HelpContext, integration?: IntegrationId) {
  return JSON.stringify([context.mode, context.workspace, context.environment, context.location.section,
    context.location.record, context.record?.kind, context.agent?.id, context.agent?.provider, context.application, context.subsection, context.metric,
    context.evidence?.id, context.evidence?.source, context.capability, integration ?? context.integration])
}
