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
const sprint6Readback = 'https://github.com/mikegtech/RUNOPS/blob/b80dadd7e82f6225c5c460bdea1faad59ef50f19/docs/operations/sprint-6-readback.md'
const codexDashboardReadback = 'https://github.com/mikegtech/RUNOPS/blob/3a979b71584938932553f2f6d4bac750db359f4e/docs/operations/sprint-6-readback.md#coding-agent-insights'
type Check = Pick<Qualification, 'state' | 'scope' | 'summary'>

function check(integration: IntegrationId, id: string, capability: string, data: Check, label: string, url?: string): Qualification {
  return { id, integration, capability, ...data, observedOn: baseline, source: { label, url } }
}

const capabilityChecks: Qualification[] = [
  check('quick', 'quick-embed', 'Registered-user embed issuance and frame render', {
    state: 'Recorded evidence', scope: 'Authorized Quick operator lab', summary: 'The embed URL was issued and a frame was visible. Content readiness, a completed SDK response, OAuth and managed tool execution are separate outcomes.',
  }, 'Quick development guide and reported operator embed check', references.quick),
  check('quick', 'quick-native-mcp', 'Native OAuth and fresh Quick-to-BMA tool execution', {
    state: 'Integration unavailable', scope: 'Private native Quick and managed investigation chain', summary: 'The callback and owner binding are pending. Gateway audience and scope need alignment, and the authenticated broker and Context path still need a live turn.',
  }, 'December 2 Quick and OAuth read-back', `${sprint6Readback}#amazon-quick-and-oauth-gateway`),
  check('quick', 'quick-native-chat-surface', 'Native Chat page and registered operator preflight', {
    state: 'Recorded evidence', scope: 'Dedicated Enterprise account and signed-in Quick browser', summary: 'The directory confirmed the registered operator was active. The signed-in Chat page showed the composer and Recents. A completed native response remains unverified.',
  }, 'December 2 Quick and OAuth read-back', `${sprint6Readback}#amazon-quick-and-oauth-gateway`),
  check('quick', 'quick-local-broker', 'Local investigation broker and preflight', {
    state: 'Recorded evidence', scope: 'Offline broker tests and dedicated connector preflight', summary: 'The local broker and readiness gates were verified in fixtures. Gateway and Cognito preflight did not establish native owner transport.',
  }, 'Quick development and verification', references.quick),
  check('bma', 'bma-direct-sprint3', 'Scoped managed investigation and independent evidence check', {
    state: 'Recorded evidence', scope: 'Sprint 3 dedicated Supervisor lab', summary: 'A direct openai.gpt-5.6-luna session used the scoped read tools. Independently checked healthy and deliberate caller-error cases supported gathering more evidence.',
  }, 'Supervisor proof', references.proof),
  check('bma', 'bma-supervisor-readiness', 'Original Supervisor configuration read-back', {
    state: 'Recorded evidence', scope: 'Dedicated Supervisor control plane and model catalog', summary: 'AWS reported the Supervisor endpoint ready and listed the configured GPT-5.6 Luna model. This check covered configuration; the direct lab runs supply the execution evidence.',
  }, 'December 2 Supervisor and Runtime read-back', `${sprint6Readback}#supervisor-context-and-runtime`),
  check('runtime', 'runtime-sprint3-probes', 'Bounded canary Runtime invocation and health probe', {
    state: 'Recorded evidence', scope: 'Sprint 3 disposable Runtime v2', summary: 'A deliberately unsupported operation returned HTTP 424. The separate health probe returned HTTP 200. The test did not establish degradation.',
  }, 'Sprint 3 infrastructure evidence', references.telemetry),
  check('runtime', 'runtime-canary-readiness', 'Exact disposable canary endpoint readiness', {
    state: 'Recorded evidence', scope: 'Dedicated canary default endpoint', summary: 'AWS reported the endpoint ready on live version 2. The earlier bounded probe supplies invocation evidence.',
  }, 'December 2 Supervisor and Runtime read-back', `${sprint6Readback}#supervisor-context-and-runtime`),
  check('gateway', 'gateway-bma-reads', 'Scoped AgentCore Gateway MCP reads', {
    state: 'Recorded evidence', scope: 'Direct Supervisor session and separate Context read Gateway', summary: 'Registry, runtime signals and approved knowledge were corroborated against scoped Context evidence. This observation does not include native Quick transport.',
  }, 'Supervisor proof', references.proof),
  check('gateway', 'gateway-quick-anonymous', 'Quick-facing Gateway anonymous denial and metadata', {
    state: 'Recorded evidence', scope: 'Dedicated OAuth MCP Gateway with zero targets', summary: 'An anonymous request returned HTTP 401. Protected-resource metadata matched the intended resource URL and Cognito issuer. Authenticated owner transport and tool execution remain unverified.',
  }, 'December 2 Quick and OAuth read-back', `${sprint6Readback}#amazon-quick-and-oauth-gateway`),
  check('registry', 'registry-canary-draft', 'Auto-detected canary and control-plane provenance', {
    state: 'Available and independently verified', scope: 'One canary in the private ACCOUNT-scoped Registry control plane', summary: 'The auto-detected DRAFT AGENT matched the dedicated READY v2 Runtime. The exact consumer lookup returned no record. AWS native Fleet View remains unverified.',
  }, 'December 2 Registry read-back', `${sprint6Readback}#agent-registry`),
  check('registry', 'registry-controls', 'Native quarantine and reinstatement', {
    state: 'Integration unavailable', scope: 'Private RUNOPS control surface', summary: 'An exact eligible target and independently authorized mutation and verification path are required. No native controls are enabled in this release.',
  }, 'Target qualification policy', references.qualification),
  check('omni', 'omni-forwards', 'Telemetry forwarding and native trace visibility', {
    state: 'Integration unavailable', scope: 'Dedicated Omni lab space', summary: 'The signed-in home reported a missing space-role permission. The shared creator still holds Space Admin. Forwarding is off and native traces remain unverified.',
  }, 'December 2 Omni access read-back', `${sprint6Readback}#cloudwatch-omni`),
  check('omni', 'omni-space-readiness', 'Omni lab space and Dataset configuration', {
    state: 'Recorded evidence', scope: 'Dedicated Omni domain and space', summary: 'AWS reported the space active, the default Dataset present, and Transaction Search using CloudWatch Logs. Owner-only data access still needs verification.',
  }, 'December 2 Omni access read-back', `${sprint6Readback}#cloudwatch-omni`),
  check('coding', 'coding-metric-readback', 'Scoped CloudWatch token series read-back', {
    state: 'Recorded evidence', scope: 'Single synthetic coding-agent metrics trial', summary: 'An independent CloudWatch query verified six token series with synthetic counts and zero paid inference.',
  }, 'Sprint 3 infrastructure evidence', references.telemetry),
  check('coding', 'coding-native-token-chart', 'Native Codex token charts', {
    state: 'Recorded evidence',
    scope: 'Signed-in CloudWatch console for one synthetic Codex trial',
    summary: 'The owner saw 8 synthetic tokens in Coding Agent Insights and Query Studio. The native token-type chart matched the independently reviewed export of 5 input and 3 output. API Requests, Active Users, and Conversation Turns were blank in the owner’s view.',
  }, 'December 2 Codex dashboard read-back', codexDashboardReadback),
  check('iam', 'iam-scoped-reads', 'Dedicated read roles and control denial', {
    state: 'Recorded evidence', scope: 'Eight scoped identities and exact canary controls', summary: 'Independent IAM simulations denied Registry and Runtime quarantine and reinstatement. The Supervisor Gateway still exposes only the three approved reads.',
  }, 'December 2 IAM read-back', `${sprint6Readback}#iam-and-native-controls`),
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
