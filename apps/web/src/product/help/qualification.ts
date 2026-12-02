import { catalog, type IntegrationId } from './catalog'
import type { ProductMode } from '../routes'

export type Maturity = 'Available and independently verified' | 'Configured but not verified' | 'Recorded evidence'
  | 'Simulated demonstration' | 'Integration unavailable' | 'Preview access pending' | 'Future capability'

export interface Qualification {
  id: string
  integration: IntegrationId
  capability: string
  state: Maturity
  scope: string
  observedOn: string
  source: { label: string; url?: string }
  summary: string
  mode?: ProductMode
}

const { references } = catalog
const baseline = '2026-12-02'
type Check = Pick<Qualification, 'state' | 'scope' | 'summary'>

function check(integration: IntegrationId, id: string, capability: string, data: Check, label: string, url?: string): Qualification {
  return { id, integration, capability, ...data, observedOn: baseline, source: { label, url } }
}

const capabilityChecks: Qualification[] = [
  check('quick', 'quick-embed', 'Registered-user embed issuance and frame render', {
    state: 'Recorded evidence', scope: 'Authorized Quick operator lab', summary: 'The embed URL was issued and a frame was visible. Content readiness, a completed SDK response, OAuth and managed tool execution are separate outcomes.',
  }, 'Quick development guide and reported operator embed check', references.quick),
  check('quick', 'quick-native-mcp', 'Native OAuth and fresh Quick-to-BMA tool execution', {
    state: 'Integration unavailable', scope: 'Private native Quick and managed investigation chain', summary: 'Native owner OAuth binding and the trusted Context activation required for a fresh managed session are pending.',
  }, 'Quick development and verification', references.quick),
  check('quick', 'quick-local-broker', 'Local investigation broker and preflight', {
    state: 'Recorded evidence', scope: 'Offline broker tests and dedicated connector preflight', summary: 'The local broker and readiness gates were verified in fixtures. Gateway and Cognito preflight did not establish native owner transport.',
  }, 'Quick development and verification', references.quick),
  check('bma', 'bma-direct-sprint3', 'Scoped managed investigation and independent evidence check', {
    state: 'Recorded evidence', scope: 'Sprint 3 dedicated Supervisor lab', summary: 'A direct openai.gpt-5.6-luna session used the scoped read tools. Independently checked healthy and deliberate caller-error cases supported gathering more evidence.',
  }, 'Supervisor proof', references.proof),
  check('runtime', 'runtime-sprint3-probes', 'Bounded canary Runtime invocation and health probe', {
    state: 'Recorded evidence', scope: 'Sprint 3 disposable Runtime v2', summary: 'A deliberately unsupported operation returned HTTP 424. The separate health probe returned HTTP 200. The test did not establish degradation.',
  }, 'Sprint 3 infrastructure evidence', references.telemetry),
  check('gateway', 'gateway-bma-reads', 'Scoped AgentCore Gateway MCP reads', {
    state: 'Recorded evidence', scope: 'Direct Supervisor session and separate Context read Gateway', summary: 'Registry, runtime signals and approved knowledge were corroborated against scoped Context evidence. This observation does not include native Quick transport.',
  }, 'Supervisor proof', references.proof),
  check('registry', 'registry-canary-draft', 'Auto-detected Registry record and scoped provenance', {
    state: 'Recorded evidence', scope: 'Exact dedicated canary in private control-plane inventory', summary: 'The auto-detected AGENT record matched the READY v2 canary and remained DRAFT. Consumer discovery and native control read-back were not established.',
  }, 'Context and Registry preflight', references.context),
  check('registry', 'registry-controls', 'Native quarantine and reinstatement', {
    state: 'Integration unavailable', scope: 'Private RUNOPS control surface', summary: 'An exact eligible target and independently authorized mutation and verification path are required. No native controls are enabled in this release.',
  }, 'Target qualification policy', references.qualification),
  check('omni', 'omni-forwards', 'Telemetry forwarding and native trace visibility', {
    state: 'Integration unavailable', scope: 'Reviewed Omni space', summary: 'Forwarding remained off following the access check. The observed native trace and application map path is still unqualified.',
  }, 'Sprint 3 infrastructure evidence', references.telemetry),
  check('coding', 'coding-metric-readback', 'Scoped CloudWatch token series read-back', {
    state: 'Recorded evidence', scope: 'Single synthetic coding-agent metrics trial', summary: 'An independent CloudWatch query verified six token series with synthetic counts and zero paid inference. Native Coding Agent Insights dashboard visibility remains unverified.',
  }, 'Sprint 3 infrastructure evidence', references.telemetry),
  check('iam', 'iam-scoped-reads', 'Dedicated read roles and control denial', {
    state: 'Recorded evidence', scope: 'Sprint 3 Supervisor and Context roles', summary: 'Independent policy read-back found these roles denied on the exact control operations.',
  }, 'Supervisor proof', references.proof),
  check('continuum', 'continuum-evaluation', 'Governance preview evaluation', {
    state: 'Preview access pending', scope: 'RUNOPS integration', summary: 'Evaluation requires authorized preview access. No findings are available.',
  }, 'RUNOPS architecture', references.architecture),
  ...(['identity', 'acp', 'gdb'] as const).map(integration => check(integration, integration + '-future',
    integration === 'identity' ? 'Delegated workload identity' : integration === 'acp' ? 'Independent enforcement integration' : 'Governed work transport', {
      state: 'Future capability', scope: 'RUNOPS architecture', summary: 'The current product has no qualified connector for this capability.',
    }, 'Integration contract', references.contract)),
]

const demoCapabilities: Partial<Record<IntegrationId, string>> = {
  quick: 'Offline RUNOPS Assistant', bma: 'Managed-session scenario', runtime: 'Runtime probe fixture',
  gateway: 'MCP evidence fixture', registry: 'Fleet and authorization scenario', coding: 'Synthetic usage charts',
  acp: 'Browser-owned approval simulation', gdb: 'Browser-owned work board',
}

export function qualificationsFor(id: IntegrationId, mode: ProductMode, additional: Qualification[] = []) {
  const capabilities = [...additional, ...capabilityChecks].filter(record => record.integration === id && (!record.mode || record.mode === mode))
  const demo = demoCapabilities[id]
  if (mode === 'showcase' && demo) return [{
    id: 'showcase-' + id, integration: id, capability: demo, state: 'Simulated demonstration' as const, scope: 'Anonymous browser showcase',
    observedOn: baseline, source: { label: 'Frozen V1.1 demonstration' }, summary: 'This demonstration uses local fixtures.',
  }, ...capabilities]
  return capabilities
}

export function quickContentObservation(observedAt: string): Qualification {
  return { id: 'operator-quick-content', integration: 'quick', capability: 'Quick Chat content readiness', state: 'Configured but not verified',
    scope: 'Current authorized operator browser session', observedOn: observedAt,
    source: { label: 'Quick Chat content readiness callback' },
    summary: 'Quick reported CONTENT_LOADED. Independent response and end-to-end OAuth and tool execution are separate checks.', mode: 'operator' }
}
