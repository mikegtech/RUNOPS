import { useEffect, useRef, useState } from 'react'
import { Button, useProduct } from '../../src/product/components'
import { Icon } from '../../src/product/icons'
import { contextLabel, metrics, resolveResources, threadKey } from '../../src/product/help/context'
import { getIntegration } from '../../src/product/help/catalog'
import { assistantSuggestions, type AssistantIntent } from '../../src/product/help/suggestions'
import type { Destination } from '../../src/product/routes'
import type { AssistantContentProps } from '../../src/product/shell'
import { useDemo } from './context'
import { agents, documents } from './fixtures'
import { useEnforcement } from './governance'
import { ShowEvidence } from './records'
import { evidenceChannel } from './screen-context'
import { agentById, collectInvestigation, pendingApprovals, statusOf } from './simulation'

type ReplyAction =
  | { kind: 'route'; label: string; section: Destination; record?: string }
  | { kind: 'evidence' | 'deny'; label: string; value: string; challenge?: number }
type Message = { speaker: 'user' | 'assistant'; text: string; actions?: ReplyAction[] }
const route = (label: string, section: Destination, record?: string): ReplyAction => ({ kind: 'route', label, section, record })
const receipt = (id: string): ReplyAction => ({ kind: 'evidence', label: id, value: id })

export function DemoAssistant({ context, visible, requestedPrompt }: AssistantContentProps) {
  const { state, setState } = useDemo()
  const { go, dialog } = useProduct()
  const enforce = useEnforcement()
  const [chats, setChats] = useState<Record<string, Message[]>>({})
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const log = useRef<HTMLDivElement>(null)
  const usedPrompt = useRef<number>(0)
  const { section, record } = context.location
  const key = threadKey(context)
  const messages = chats[key] ?? []
  const draft = drafts[key] ?? ''
  const caseView = state.investigations.find(row => row.id === record)
  const proposal = state.approvals.find(row => row.id === record)
  const item = state.work.find(row => row.id === record)
  const target = context.agent ? agentById(context.agent.id) : undefined
  const choices = assistantSuggestions(context)

  function answer(question: string, intent?: AssistantIntent): { text: string; actions?: ReplyAction[] } {
    const query = question.toLowerCase().replace(/[.!?]+$/, '')
    // Only explicit demo commands scoped to a selected record can collect or test enforcement.
    if (intent === 'collect' || /^(?:request (?:a simulated|an) investigation|collect evidence for this investigation)$/.test(query)) {
      const active = target && state.investigations.find(row => row.agent === target.id && row.kind !== 'reinstatement'
        && !['Closed', 'Verified'].includes(row.status))
      if (!target || (section !== 'agents' && (!caseView || active?.id !== caseView.id || context.record?.kind !== 'investigation'
        || context.record.executor !== 'bedrock-managed-agents'))) return {
        text: 'Select the agent or active managed investigation before requesting synthetic evidence collection.',
        actions: [route('Choose an agent', 'agents')],
      }
      const result = collectInvestigation(state, target.id)
      if (result.state !== state) setState(result.state)
      const view = result.state.investigations.find(row => row.id === result.id)
      if (view) return {
        text: `The simulated Run Team Supervisor recorded scoped evidence for ${target.name}. ${view.next}`,
        actions: [route('Open ' + view.id, 'investigations', view.id), ...view.ev.slice(0, 2).map(receipt)],
      }
    }
    if (intent === 'deny' || query === 'attempt execution without authorization') return {
      text: 'An independent check requires a target-bound decision before consequential changes.',
      actions: target ? [{ kind: 'deny', label: 'Test independent enforcement', value: target.id, challenge: 4 }] : undefined,
    }
    if (context.subsection === 'appearance' || intent === 'appearance') return {
      text: 'Light and dark themes are saved for this browser. Appearance does not change workspace access or AWS settings.',
    }
    if (context.integration) return {
      text: getIntegration(context.integration).why + ' Use its qualification guide for the evidence and scope.',
      actions: [route('Browse connections', 'connections')],
    }
    if (context.evidence) {
      const selected = state.evidence.find(row => row.id === context.evidence?.id)
      if (selected) return { text: `${selected.name} is sourced from ${selected.source}. ${selected.body}`, actions: [receipt(selected.id)] }
    }
    if (proposal) {
      if (intent === 'invalidation' || /invalidat|expir|chang.*scope/.test(query)) return {
        text: 'A different target, operation, scope, environment or revision requires a new decision. An expired or previously used approval cannot authorize another operation.',
        actions: [route('Policy · rev 4', 'knowledge', 'POL-007')],
      }
      if (intent === 'evidence' || /evidence|reason|support/.test(query)) {
        const scoped = state.investigations.find(view => view.id === proposal.investigation)
        return { text: proposal.reason, actions: (scoped?.ev ?? ['EV-104', 'EV-105']).slice(0, 3).map(receipt) }
      }
      return { text: `Revision ${proposal.revision} proposes ${proposal.operation} for ${target?.name ?? 'the bound target'} under POL-007 revision 4. The request is ${proposal.status.toLowerCase()}.`,
        actions: [route('Review request', 'approvals', proposal.id)] }
    }
    if (caseView) return {
      text: `${caseView.name} uses ${caseView.provider} in this simulation. Its status is ${caseView.status.toLowerCase()}. ${caseView.next}`,
      actions: [route('Open investigation', 'investigations', caseView.id), ...caseView.ev.slice(0, 3).map(receipt)],
    }
    if (intent === 'discover' || (!record && /discover|inventory provenance/.test(query))) return {
      text: 'AWS-discovered records use Agent Registry lineage. Engineering sessions are associated by the application; their association has separate provenance.',
      actions: [route('View fleet', 'agents')],
    }
    if ((section === 'agents' || section === 'overview') && !target && (intent === 'attention' || /attention|fleet health/.test(query))) {
      const alerts = agents.filter(agent => statusOf(state, agent) !== 'Healthy')
      return { text: `${alerts.length} agents require attention. ${alerts.map(agent => `${agent.name} (${statusOf(state, agent).toLowerCase()})`).join(', ')}.`, actions: [route('View fleet', 'agents')] }
    }
    if (section === 'observability') {
      if (context.metric === 'token-usage') return {
        text: 'The fictional RUNOPS Context Engineer sample used 18,400 tokens against a 12,000-token baseline for the same task class. This view does not break down the difference across other sessions.',
        actions: [route('Open usage investigation', 'investigations', 'INV-041'), receipt('EV-106')],
      }
      if (context.metric === 'p95-latency') return {
        text: 'P95 is the duration at or below which roughly 95% of measured requests fall. Compare the same runtime endpoint, time window and sample count.',
        actions: [route('Open Observability', 'observability')],
      }
      return { text: `Compare the selected ${context.metric ? metrics[context.metric] : 'execution'} signal over the same scope and observation window.` }
    }
    if (section === 'knowledge') {
      const material = documents.find(row => row.id === record)
      if (material) return {
        text: `${material.name} (revision ${material.rev}) is owned by ${material.owner}. ${intent === 'retrieval' && context.record?.kind === 'knowledge'
          ? context.record.retrieval === 'scoped-mcp' ? 'This artifact describes the scoped MCP retrieval path.' : 'This revision is pinned in the reviewed application repository.'
          : material.body}`,
        actions: [route('Open ' + material.id, 'knowledge', material.id)],
      }
    }
    if (item) return { text: `${item.title} is ${item.status.toLowerCase()}. ${target?.name ?? 'The assigned agent'} owns the work.`,
      actions: [receipt(item.ev), route('Open assignment', 'work', item.id)] }
    if (context.record?.kind === 'application') {
      const relationships = resolveResources(context).direct.map(item => getIntegration(item.id).name)
      return {
        text: relationships.length
          ? `${context.application} shows ${relationships.join(', ')} in the current synthetic dependency view.`
          : 'This selection has no named provider relationship.',
        actions: [route('Open dependency map', 'applications', record)],
      }
    }
    if (section === 'agents' && target) {
      if (intent === 'tools' || /tool|capabilit/.test(query)) return {
        text: context.agent?.scopedTools
          ? 'Its synthetic scope permits read-only Registry, runtime signals and runbook tools: registry.lookup, runtime.read and runbook.get. AWS permissions and human approval stay separate.'
          : 'No scoped AWS MCP catalog is associated with this agent in the current view.',
      }
      if (intent === 'evidence' || /evidence|recommendation/.test(query)) {
        const latest = state.investigations.find(row => row.agent === target.id)
        return latest ? { text: latest.next, actions: [route('Open latest case', 'investigations', latest.id), ...latest.ev.slice(0, 2).map(receipt)] }
          : { text: 'There is no recorded recommendation for this agent in the simulation.' }
      }
      return { text: `${target.name} is responsible for ${target.role.toLowerCase()} in ${target.app}. Its current assignment is ${target.assignment}.`,
        actions: [route('Agent detail', 'agents', target.id)] }
    }
    if (section === 'approvals' || (section === 'overview' && /approv|awaiting|decision/.test(query))) return {
      text: `${pendingApprovals(state).length} simulated actions await a human decision. Open one to review its exact target and revision.`,
      actions: [route('Open approval inbox', 'approvals')],
    }
    if (section === 'security' || /polic|boundar/.test(query)) return {
      text: 'POL-007 binds a human decision to the exact operation, target and revision. A separate read verifies the resulting state.',
      actions: [route('Policy · rev 4', 'knowledge', 'POL-007')],
    }
    return { text: record ? 'This record is unavailable in the current workspace.' : 'Choose a record or signal to ask about its evidence and applicable resources.',
      actions: [route('Browse connections', 'connections')] }
  }

  function send(text: string, intent?: AssistantIntent) {
    const question = text.trim().slice(0, 1600)
    if (!question) return
    const reply = answer(question, intent)
    setChats(previous => ({ ...previous, [key]: [...(previous[key] ?? []), { speaker: 'user', text: question }, { speaker: 'assistant', ...reply }] }))
    setDrafts(previous => ({ ...previous, [key]: '' }))
  }

  function runAction(action: ReplyAction) {
    if (action.kind === 'route') go({ section: action.section, record: action.record })
    else if (action.kind === 'deny') enforce(action.value, caseView?.id, action.challenge)
    else {
      const found = state.evidence.find(row => row.id === action.value)
      const source = found && evidenceChannel(found)
      if (found) dialog(found.name, <ShowEvidence item={found} />, source ? { evidence: { id: found.id, source, label: found.name } } : undefined)
    }
  }

  useEffect(() => {
    if (visible && requestedPrompt && requestedPrompt.serial !== usedPrompt.current) {
      usedPrompt.current = requestedPrompt.serial
      send(requestedPrompt.text)
    }
  }, [visible, requestedPrompt])
  useEffect(() => {
    if (visible && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [messages.length, visible])

  return <>
    <div className="conversation" ref={log} role="log" aria-label="Simulated conversation">
      <div className="msg"><strong className="speaker"><Icon name="agents" size={15} /> Run Team Supervisor</strong>
        I’m reviewing {contextLabel(context)} with you. I can collect synthetic evidence, explain recommendations and prepare an approval request.</div>
      {messages.map((message, index) => <article className={`msg ${message.speaker === 'user' ? 'user' : ''}`} key={index}
        data-showcase-assistant-reply={message.speaker === 'assistant' && index === messages.length - 1 ? '' : undefined}>
        <strong className="speaker">{message.speaker === 'user' ? 'You' : <><Icon name="agents" size={14} /> Run Team Supervisor</>}</strong>
        {message.text}
        {!!message.actions?.length && <div className="actions">{message.actions.map((action, order) =>
          <Button key={order} variant="sm" onClick={() => runAction(action)}>{action.label}</Button>)}</div>}
      </article>)}
      {!messages.length && <div className="suggestions">{choices.map((prompt, index) => <button key={prompt.intent} type="button"
        data-showcase-assistant-preset={index === 0 ? '' : undefined} onClick={() => send(prompt.text, prompt.intent)}>{prompt.text}</button>)}</div>}
    </div>
    <div className="composer">
      <form onSubmit={event => { event.preventDefault(); send(draft) }}>
        <textarea aria-label="Message the RUNOPS Assistant" placeholder="Ask about this workspace…" maxLength={1600} rows={1} value={draft}
          onChange={event => { const value = event.currentTarget.value; setDrafts(previous => ({ ...previous, [key]: value })) }} />
        <Button type="submit" variant="primary" aria-label="Send message" disabled={!draft.trim()}><Icon name="up" size={18} /></Button>
      </form>
      <small className="meta">Quick Chat simulation · Human authorization required for actions</small>
    </div>
  </>
}
