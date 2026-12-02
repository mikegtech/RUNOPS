import { catalog, getIntegration, type IntegrationId, type Resource } from './catalog'
import { resolveResources, type HelpContext } from './context'
import { qualificationsFor } from './qualification'

export type Citation = { title: string; url: string }
export interface KnowledgeRequest {
  question: string
  integration: IntegrationId
}
export interface KnowledgeAnswer {
  text: string
  citations: Citation[]
}
export interface KnowledgeAdapter {
  answer(request: KnowledgeRequest): KnowledgeAnswer
}

const citation = ({ title, url }: Resource): Citation => ({ title, url })
const reference = (url: string, title = 'Pinned RUNOPS implementation reference'): Citation => ({ title, url })
export const curatedKnowledge: KnowledgeAdapter = {
  answer({ question, integration }) {
    const service = getIntegration(integration)
    const q = question.toLowerCase()
    const docs = (...categories: string[]) => service.resources.filter(row => categories.includes(row.category)).slice(0, 3).map(citation)
    const withProof = (text: string, citations: Citation[] = []) =>
      ({ text, citations: [...citations, reference(service.architecture)] })
    if (/quarantine|reinstate|delete|publish|execute|credential|private evidence/.test(q) && !/how|permission|explain|implement/.test(q)) {
      return { text: 'AWS Knowledge explains documentation and policy. Operational decisions belong in the RUNOPS approval workflow with a specific human decision and separate verification. Nothing was executed.',
        citations: [reference(catalog.references.contract, 'RUNOPS authorization contract')] }
    }
    if (integration === 'continuum') return withProof('Continuum access is pending. Review the public preview terms before planning a scoped evaluation.', service.resources.map(citation))
    if (/pric|cost/.test(q)) return withProof(
      'Use the current pricing page for the selected capability and Region. Include model, runtime, tool calls, downstream resources and telemetry retention where applicable. Preview terms may differ.',
      docs('Pricing'))
    if (/what .*verif|proven|working|\blive\b/.test(q)) return withProof(qualificationsFor(integration, 'operator').map(row => row.summary).join(' '), docs('Service overview'))
    if (integration === 'quick' && /permission|iam|oauth|implement|setup|configure|embed|mcp/.test(q)) return withProof(
      'Resolve the registered Quick user on the server, generate a short-lived embed URL for the exact allowed origin and mount the supported SDK. Verify a visible response and qualify OAuth identity, tool execution and owner-bound evidence separately.',
      docs('APIs and SDKs', 'Security and IAM', 'Integration documentation'))
    if (/permission|iam|security/.test(q)) return withProof(
      'Separate the application user, session role, Runtime execution role and Gateway target permissions. Grant only the exact capability and resources each caller requires. Human approval and IAM permissions remain independent.',
      docs('Security and IAM'))
    if (/implement|another application|setup|configure/.test(q)) return withProof(
      service.guidance.steps.join(' ') + ' ' + service.guidance.check, docs('Getting started', 'Integration documentation'))
    if (integration === 'gateway' && /\btools?\b|\bmcp\b/.test(q)) return withProof(
      'Gateway exposes the scoped Registry, runtime signals and approved runbook reads. Each read must match the authorized investigation and target. Discovery lists tools, while IAM and the server-side identity binding govern invocation.',
      [...docs('Integration documentation', 'Security and IAM'), reference(catalog.references.contract, 'RUNOPS scoped tool contract')])
    if (integration === 'cloudwatch' && /p95|percentile|latency/.test(q)) return withProof(
      'P95 is the duration at or below which roughly 95% of samples fall. Compare the same runtime dimensions, period and units, and check the sample count.',
      docs('Integration documentation'))
    if (integration === 'coding' && /token|instrument|session|opentelemetry/.test(q)) return withProof(
      'Compare token histograms for the same task class and session. OpenTelemetry instrumentation separates input and output tokens; the showcase sample uses synthetic counts.',
      service.resources.filter(row => row.id === 'coding-opentelemetry-token-instrumentation' || row.category === 'Getting started').slice(0, 3).map(citation))
    if (integration === 'runtime' && /probe|latency|health|perform/.test(q)) return withProof(
      'Use health probes and latency from the exact Runtime endpoint. Compare the same interval and distinguish caller errors from workload degradation.',
      service.resources.filter(row => row.id === 'runtime-performance-metrics' || row.category === 'Getting started').slice(0, 3).map(citation))
    if (integration === 'bma' && /isolat|session/.test(q)) return withProof(
      'BMA retains state in a managed session. AgentCore Runtime provides a separate compute isolation layer. RUNOPS binds the authenticated owner, investigation and target to the session and closes the lease after reconciling scoped evidence.',
      docs('Integration documentation', 'Security and IAM'))
    if (integration === 'registry' && /discover|registry/.test(q)) return withProof(
      'Registry auto-detection observes supported workloads within the configured account or organization and Region. An application-associated engineering session needs a matching provider observation before it can be called Registry-discovered.', docs('Service overview'))
    return withProof(service.description + ' ' + service.why + ' ' + service.guidance.check, docs('Service overview', 'Getting started'))
  },
}

const names: Partial<Record<IntegrationId, RegExp>> = {
  quick: /\b(?:amazon quick|aws quick|quick suite|quick chat|quick embedding|quicksight)\b/i,
  bma: /\b(?:bedrock managed agents|bma)\b/i,
  runtime: /\b(?:agentcore runtime|runtime endpoint)\b/i,
  gateway: /\b(?:agentcore gateway|mcp gateway)\b/i,
  registry: /\bagent registry\b/i,
  coding: /\b(?:coding agent insights|opentelemetry)\b/i,
  omni: /\b(?:cloudwatch )?omni\b/i,
  cloudwatch: /\bcloudwatch\b(?! omni)/i,
  iam: /\b(?:aws iam|iam policy|iam permissions)\b/i,
  identity: /\bagentcore identity\b/i, continuum: /\b(?:aws )?continuum\b/i,
  acp: /\bagent control platform\b/i, gdb: /\bgoverned delivery board\b/i,
}

export function selectKnowledgeIntegration(question: string, selected: IntegrationId | undefined, candidates: IntegrationId[]) {
  const mentioned = (Object.keys(names) as IntegrationId[]).filter(id => names[id]?.test(question))
  if (mentioned.length) return mentioned.length === 1 ? mentioned[0] : undefined
  return selected ?? (candidates.length === 1 ? candidates[0] : undefined)
}

const serviceQuestions: Partial<Record<IntegrationId, string[]>> = {
  quick: ['What permissions does this service require?', 'How do Quick embedding and OAuth work?', 'What has RUNOPS verified for Amazon Quick?'],
  registry: ['How does Agent Registry discover workloads?', 'What has RUNOPS verified for Agent Registry?'],
  bma: ['How are BMA sessions isolated?', 'What has RUNOPS verified for Bedrock Managed Agents?'],
  gateway: ['Which MCP tools does AgentCore Gateway expose?', 'What permissions does AgentCore Gateway require?'],
  coding: ['How does OpenTelemetry instrument token usage?', 'What has RUNOPS verified for Coding Agent Insights?'],
  cloudwatch: ['What does P95 mean in CloudWatch?', 'How do I compare runtime latency samples?'],
  runtime: ['How are AgentCore Runtime health probes interpreted?', 'Where are AgentCore Runtime performance metrics measured?'],
  iam: ['What permissions does this operation need?', 'How does IAM relate to human authorization?'],
}

export function knowledgeSuggestions(context: HelpContext, selected?: IntegrationId) {
  const ids = selected ? [selected] : resolveResources(context).direct.map(item => item.id)
  return ids.flatMap((integration, index) => (serviceQuestions[integration] ?? [`What has RUNOPS verified for ${getIntegration(integration).name}?`])
    .slice(0, ids.length > 1 && index > 0 ? 1 : 3).map(text => ({ integration, text }))).slice(0, 5)
}
