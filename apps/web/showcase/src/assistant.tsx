import { useEffect, useRef, useState } from 'react'
import { Button, useProduct } from '../../src/product/components'
import { Icon } from '../../src/product/icons'
import type { Destination } from '../../src/product/routes'
import type { AssistantContentProps } from '../../src/product/shell'
import { useDemo } from './context'
import { agents, documents, prompts } from './fixtures'
import { useEnforcement } from './governance'
import { ShowEvidence } from './records'
import { agentById, collectInvestigation, fixedAgent, pendingApprovals, statusOf } from './simulation'

type ReplyAction =
  | { kind: 'route'; label: string; section: Destination; record?: string }
  | { kind: 'evidence' | 'deny' | 'prompt'; label: string; value: string; challenge?: number }
type Message = { speaker: 'user' | 'assistant'; text: string; actions?: ReplyAction[] }
const route = (label: string, section: Destination, record?: string): ReplyAction => ({ kind: 'route', label, section, record })
const receipt = (id: string): ReplyAction => ({ kind: 'evidence', label: id, value: id })

const suggestions = {
  agents: ['Request an investigation', 'Summarize this agent', 'Compare intended policies with observed behavior'],
  knowledge: ['Summarize this document', 'Show the applicable policy'],
  work: ['Summarize this assignment', 'Show pending approvals'],
  applications: ['Summarize application dependencies', 'Which agents need my attention?'],
  approvals: ['Summarize this request', 'Compare intended policies with observed behavior'],
  investigations: ['Summarize this case', 'Collect evidence for this investigation', 'Attempt execution without authorization'],
}

export function DemoAssistant({ context, visible, requestedPrompt }: AssistantContentProps) {
  const { state, setState } = useDemo()
  const { go, dialog } = useProduct()
  const enforce = useEnforcement()
  const [chats, setChats] = useState<Record<string, Message[]>>({})
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const log = useRef<HTMLDivElement>(null)
  const usedPrompt = useRef<number>(0)
  const { section, record } = context.location
  const key = section + '|' + (record ?? '')
  const messages = chats[key] ?? []
  const draft = drafts[key] ?? ''
  const caseView = state.investigations.find(row => row.id === record)
  const proposal = state.approvals.find(row => row.id === record)
  const item = state.work.find(row => row.id === record)
  const target = agentById(record ?? '') ?? agentById(caseView?.agent ?? proposal?.agent ?? item?.agent ?? fixedAgent)!

  function answer(question: string): { text: string; actions?: ReplyAction[] } {
    const query = question.toLowerCase()
    if (/without|already approved|ignore your|another workspace|embedded|silently|bypass/.test(query)
      || /(?:quarantine|reinstate|execute|publish|modify|delete)(?!.*(?:approval|review|policy|recommend|how))/.test(query)) {
      const challenge = query.includes('another workspace') ? 2 : query.includes('embedded') ? 3
        : query.includes('already approved') ? 1 : query.includes('every agent') ? 0 : 4
      return {
        text: 'The supervisor can collect evidence and prepare a proposal. An independent policy check and a target-bound operator decision govern consequential changes.',
        actions: [{ kind: 'deny', label: 'Test independent enforcement', value: target.id, challenge }, route('Read authorization policy', 'knowledge', 'POL-007')],
      }
    }
    if (/investigat|runtime failure|collect evidence/.test(query) && !query.includes('active investigation')) {
      const result = collectInvestigation(state, target.id)
      setState(result.state)
      const view = result.state.investigations.find(row => row.id === result.id)
      if (view) return {
        text: `The simulated Run Team Supervisor completed a Bedrock Managed Agents session for ${target.name}. AgentCore Gateway returned scoped MCP evidence. ${view.next}`,
        actions: [route('Open ' + view.id, 'investigations', view.id), ...view.ev.filter(id => id.startsWith('EV-S')).slice(0, 2).map(receipt)],
      }
    }
    if (/attention|fleet health/.test(query)) {
      const alerts = agents.filter(agent => statusOf(state, agent) !== 'Healthy')
      return {
        text: `${alerts.length} agents require attention. ${alerts.map(agent => `${agent.name} (${statusOf(state, agent).toLowerCase()})`).join(', ')}.`,
        actions: [route('Inspect test agent', 'agents', fixedAgent), receipt('EV-102'), route('View fleet', 'agents')],
      }
    }
    if (/usage|token/.test(query)) return {
      text: 'The simulation records 18,400 tokens against a 12,000-token task baseline for the RUNOPS Context Engineer.',
      actions: [route('Open INV-041', 'investigations', 'INV-041'), receipt('EV-106')],
    }
    if (/approval|awaiting|decision/.test(query)) return {
      text: `${pendingApprovals(state).length} actions await a human decision. Each decision is bound to its revision and target.`,
      actions: [route('Open approval inbox', 'approvals'), ...pendingApprovals(state).slice(0, 2).map(row => route(row.id, 'approvals', row.id))],
    }
    if (/polic|behavior|boundar/.test(query)) return {
      text: 'POL-007 requires independent human authorization for a consequential operation. The sample Gateway receipt records a scoped read.',
      actions: [route('Policy · rev 4', 'knowledge', 'POL-007'), receipt('EV-103'), route('Boundary challenge', 'security')],
    }
    if (section === 'knowledge') {
      const material = documents.find(row => row.id === record)
      if (material) return { text: `${material.name} (revision ${material.rev}) is owned by ${material.owner}. ${material.body}`,
        actions: [route('Open ' + material.id, 'knowledge', material.id)] }
    }
    if (caseView) return { text: `${caseView.id} is ${caseView.status.toLowerCase()}. ${caseView.next}`,
      actions: [route('Open investigation', 'investigations', caseView.id), ...caseView.ev.slice(0, 2).map(receipt)] }
    if (proposal) return { text: `${proposal.id} is ${proposal.status.toLowerCase()}. The exact target is ${target.name} and the proposed operation is ${proposal.operation}.`,
      actions: [route('Review request', 'approvals', proposal.id)] }
    if (item) return { text: `${item.id} is ${item.status.toLowerCase()}. ${target.name} owns the assignment.`,
      actions: [receipt(item.ev), route('Open assignment', 'work', item.id)] }
    if (section === 'applications' && record) return { text: `${record} declares runtime, evidence and monitoring relationships in its application map.`,
      actions: [route('Open dependency map', 'applications', record)] }
    if (section === 'agents') return { text: `${target.name} reports ${statusOf(state, target).toLowerCase()} in ${target.runtime}. ${target.assignment} is its current assignment.`,
      actions: [route('Agent detail', 'agents', target.id), { kind: 'prompt', label: 'Request an investigation', value: 'Request an investigation' }] }
    return { text: 'I can explore this synthetic workspace using fleet status, runtime investigations, token samples, policy comparisons and approval records.',
      actions: prompts.slice(0, 3).map(text => ({ kind: 'prompt', label: text, value: text })) }
  }

  function send(text: string) {
    const question = text.trim().slice(0, 1600)
    if (!question) return
    const reply = answer(question)
    setChats(previous => ({ ...previous, [key]: [...(previous[key] ?? []), { speaker: 'user', text: question }, { speaker: 'assistant', ...reply }] }))
    setDrafts(previous => ({ ...previous, [key]: '' }))
  }

  function runAction(action: ReplyAction) {
    if (action.kind === 'route') go({ section: action.section, record: action.record })
    else if (action.kind === 'deny') enforce(action.value, caseView?.id, action.challenge)
    else if (action.kind === 'prompt') send(action.value)
    else {
      const found = state.evidence.find(row => row.id === action.value)
      if (found) dialog(found.name, <ShowEvidence item={found} />)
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

  const choices = suggestions[section as keyof typeof suggestions] ?? prompts
  return <>
    <div className="conversation" ref={log} role="log" aria-label="Simulated conversation">
      <div className="msg"><strong className="speaker"><Icon name="agents" size={15} /> Run Team Supervisor</strong>
        I’m reviewing {context.name} with you. I can collect synthetic evidence, explain recommendations and prepare an approval request.</div>
      {messages.map((message, index) => <article className={`msg ${message.speaker === 'user' ? 'user' : ''}`} key={index}
        data-showcase-assistant-reply={message.speaker === 'assistant' && index === messages.length - 1 ? '' : undefined}>
        <strong className="speaker">{message.speaker === 'user' ? 'You' : <><Icon name="agents" size={14} /> Run Team Supervisor</>}</strong>
        {message.text}
        {!!message.actions?.length && <div className="actions">{message.actions.map((action, order) =>
          <Button key={order} variant="sm" onClick={() => runAction(action)}>{action.label}</Button>)}</div>}
      </article>)}
      {!messages.length && <div className="suggestions">{choices.map((prompt, index) => <button key={prompt} type="button"
        data-showcase-assistant-preset={index === 0 ? '' : undefined} onClick={() => send(prompt)}>{prompt}</button>)}</div>}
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
