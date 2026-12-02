import type { HelpContext } from './context'

export type AssistantIntent = 'attention' | 'discover' | 'responsibility' | 'tools' | 'evidence' | 'collect'
  | 'deny' | 'tokens' | 'contributors' | 'latency' | 'signal' | 'operation' | 'invalidation' | 'document' | 'retrieval'
  | 'case' | 'verification' | 'dependencies' | 'assignment' | 'policy' | 'integration' | 'appearance'
export type AssistantSuggestion = { intent: AssistantIntent; text: string }
const ask = (intent: AssistantIntent, text: string): AssistantSuggestion => ({ intent, text })
const evidence = ask('evidence', 'What evidence supports this record?')
const policy = ask('policy', 'Which policy applies here?')

export function assistantSuggestions(context: HelpContext): AssistantSuggestion[] {
  const { record, agent, integration, subsection, metric, location } = context
  if (integration) return [ask('integration', 'How does this integration fit this workspace?')]
  if (subsection === 'appearance') return [ask('appearance', 'What does changing appearance affect?')]
  if (context.evidence) return [evidence, ask('verification', 'How is this evidence verified?')]
  if (record?.kind === 'agent') {
    if (subsection === 'agent-capabilities') return [ask('tools', 'Which tools can it invoke?'), policy]
    if (subsection === 'agent-evidence') return [evidence, ask('verification', 'How was its evidence verified?')]
    const overview = [ask('responsibility', 'What is this agent responsible for?'), ask('tools', 'Which tools can it invoke?'),
      ask('evidence', 'What evidence supports its latest recommendation?')]
    return agent?.provider === 'bedrock-managed-agents' ? overview : [ask('collect', 'Request an investigation'), ...overview.slice(0, 2)]
  }
  if (record?.kind === 'investigation') return [ask('case', 'Summarize this case'), evidence,
    ...(record.executor === 'bedrock-managed-agents' ? [ask('collect', 'Collect evidence for this investigation')] : []),
    ask('deny', 'Attempt execution without authorization')]
  if (record?.kind === 'approval') return [ask('operation', 'What operation is being authorized?'),
    ask('evidence', 'What evidence supports this request?'), ask('invalidation', 'What invalidates this authorization?')]
  if (record?.kind === 'knowledge') return [ask('document', 'Summarize this document'), ask('retrieval', 'How is this revision retrieved?')]
  if (record?.kind === 'application') return [ask('dependencies', subsection === 'dependency-telemetry'
    ? 'What telemetry relates to this application?' : 'Which relationships are associated with this application?')]
  if (record?.kind === 'work') return [ask('assignment', 'Summarize this assignment'), evidence]
  if (location.section === 'observability') {
    if (metric === 'token-usage') return [ask('tokens', 'Why is token consumption elevated?'), ask('contributors', 'Which engineering sessions contributed to this usage?')]
    if (metric === 'p95-latency') return [ask('latency', 'What does P95 latency measure?'), ask('verification', 'How can I verify the latency sample?')]
    return [ask('signal', 'What does the selected signal tell me?')]
  }
  if (location.section === 'agents' || location.section === 'overview') return [ask('attention', 'Which agents require attention?'), ask('discover', 'How were these agents discovered?')]
  if (location.section === 'settings') return [ask('appearance', 'How do workspace preferences work?')]
  if (location.section === 'connections') return [ask('integration', 'Where can I check integration qualification?')]
  return [policy]
}
