import { catalog, getIntegration, type IntegrationId, type Resource } from './catalog'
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
    if (integration === 'bma' && /isolat|session/.test(q)) return withProof(
      'BMA retains state in a managed session. AgentCore Runtime provides a separate compute isolation layer. RUNOPS binds the authenticated owner, investigation and target to the session and closes the lease after reconciling scoped evidence.',
      docs('Integration documentation', 'Security and IAM'))
    if (integration === 'registry' && /discover|registry/.test(q)) return withProof(
      'Registry auto-detection observes supported workloads within the configured account or organization and Region. An application-associated engineering session needs a matching provider observation before it can be called Registry-discovered.', docs('Service overview'))
    return withProof(service.description + ' ' + service.why + ' ' + service.guidance.check, docs('Service overview', 'Getting started'))
  },
}

export function selectKnowledgeIntegration(question: string, selected: IntegrationId | undefined, context: IntegrationId[]) {
  if (selected) return selected
  if (/gateway|\bmcp\b/i.test(question)) return 'gateway'
  if (/bedrock|\bbma\b|session isolation/i.test(question)) return 'bma'
  if (/registry|discover workloads/i.test(question)) return 'registry'
  return context[0] ?? 'bma'
}
