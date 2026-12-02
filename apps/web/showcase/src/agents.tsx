import { useState } from 'react'
import { Badge, Box, Button, Callout, DataTable, Empty, Facts, Filter, Navigate, PageHeading, Panel, RecordLink, SimulationLabel, Tabs, useProduct } from '../../src/product/components'
import { Icon } from '../../src/product/icons'
import { subsectionNames, type Subsection } from '../../src/product/help/context'
import { useDemo } from './context'
import { agents } from './fixtures'
import type { Agent } from './model'
import { ActualEvidenceBoundary, CaseLink, EvidenceRows, MissingRecord } from './records'
import { agentById, proposeOperation, statusOf } from './simulation'

const groups = ['All sources', 'AWS Registry', 'Application session']
const statuses = ['All statuses', 'Healthy', 'Degraded', 'Offline', 'Quarantined']
const sorts = ['Attention first', 'Name A–Z', 'Last observed']

function FleetCard({ agent, status }: { agent: Agent; status: string }) {
  return <Navigate className="panel tile" section="agents" record={agent.id}>
    <span className="tiletop"><Box icon={agent.source === 'AWS Registry' ? 'agents' : 'terminal'} /><Badge>{status}</Badge></span>
    <strong>{agent.name}</strong><p>{agent.role} · {agent.app}</p>
    <Facts values={[[ 'Provider', agent.provider ], ['Source', agent.source], ['Assignment', agent.assignment], ['Last observed', agent.time + ' UTC']]} />
  </Navigate>
}

export function Agents({ id }: { id?: string }) {
  const { state } = useDemo()
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState(groups[0])
  const [status, setStatus] = useState(statuses[0])
  const [sort, setSort] = useState(sorts[0])
  const [view, setView] = useState('Table')
  const [side, setSide] = useState(false)
  if (id) {
    const match = agentById(id)
    return match ? <AgentDetail key={id} agent={match} /> : <MissingRecord />
  }
  const rank = ['Degraded', 'Offline', 'Quarantined', 'Healthy']
  const rows = agents.filter(agent => (group === groups[0] || agent.source === group) && (status === statuses[0] || statusOf(state, agent) === status)
    && [agent.name, agent.role, agent.app, agent.provider, agent.assignment, agent.id].some(value => value.toLowerCase().includes(query.trim().toLowerCase())))
    .sort((left, right) => sort === sorts[1] ? left.name.localeCompare(right.name)
      : sort === sorts[2] ? right.time.localeCompare(left.time)
        : rank.indexOf(statusOf(state, left)) - rank.indexOf(statusOf(state, right)))
  return <><PageHeading title="Agent fleet" description="Registry-discovered agents and application-associated engineering sessions." tools={<SimulationLabel />} />
    <div className="toolbar">
      <Button icon="layers" aria-expanded={side} onClick={() => setSide(!side)}>{side ? 'Hide groups' : 'Agent groups'}</Button>
      <label className="searchfield"><Icon name="search" size={16} /><input aria-label="Search agents" placeholder="Search agents…" value={query} onChange={event => setQuery(event.currentTarget.value)} /></label>
      <Filter name="Evidence source" values={groups} value={group} change={setGroup} />
      <Filter name="Operational status" values={statuses} value={status} change={setStatus} />
      <Filter name="Sort agents" values={sorts} value={sort} change={setSort} />
      <Tabs values={['Table', 'Cards']} value={view} change={setView} segment />
    </div>
    <div className={side ? 'withside' : undefined}>
      {side && <aside className="sidepanel" aria-label="Agent groups"><h3>Agent groups</h3>{groups.map(value =>
        <button key={value} type="button" className={value === group ? 'on' : undefined} onClick={() => setGroup(value)}>{value}</button>)}</aside>}
      <div>{!rows.length ? <Empty title="No matching agents">Try a different search or status filter.</Empty> : <>
        {view === 'Table' && <div className="panel desktoplist"><DataTable headers={['Agent', 'Provider / model', 'Application', 'Status', 'Current assignment', 'Last observed']}
          rows={rows.map(agent => ({ key: agent.id, cells: [
            <><Navigate section="agents" record={agent.id}>{agent.name}</Navigate><small>{agent.id} · {agent.role}</small></>,
            <>{agent.provider}<small>{agent.model}</small></>,
            <Navigate section="applications" record={agent.app}>{agent.app}</Navigate>, <Badge>{statusOf(state, agent)}</Badge>,
            agent.assignment, <span className="mono">{agent.time} UTC</span>,
          ] }))} /></div>}
        <div className={view === 'Table' ? 'mobilelist tilegrid' : 'tilegrid'}>{rows.map(agent => <FleetCard key={agent.id} agent={agent} status={statusOf(state, agent)} />)}</div>
      </>}</div>
    </div>
  </>
}

const detailTabs = ['agent-operations', 'agent-capabilities', 'agent-evidence'] as const satisfies Subsection[]

export function AgentDetail({ agent }: { agent: Agent }) {
  const { state, setState } = useDemo()
  const { ask, environment, dialog, go, notify, subsection, setSubsection } = useProduct()
  const tab = detailTabs.find(item => item === subsection) ?? 'agent-operations'
  const status = statusOf(state, agent)
  const cases = state.investigations.filter(view => view.agent === agent.id)
  const evidenceIds = [...new Set([...cases.flatMap(view => view.ev), 'EV-104'])]
  const assignments = state.work.filter(item => item.agent === agent.id)
  const observations = <Panel title="Runtime observations"><Facts values={[
    ['Last observation', agent.time + ' UTC'], ['Probe result', agent.id === 'AG-001' ? '3 timeouts / 12 probes' : status],
    ['Evidence channel', agent.source], ['Observed session', agent.runtime],
  ]} /></Panel>

  function prepare() {
    const result = proposeOperation(state, agent.id, status === 'Quarantined' ? 'Reinstate agent' : 'Quarantine agent')
    setState(result.state)
    if (result.id) go({ section: 'approvals', record: result.id })
    else notify('Reinstatement requires verified containment first.')
  }

  return <>
    <PageHeading title={agent.name} description={agent.role + ' · ' + agent.app} detail tools={<><Badge>{status}</Badge><SimulationLabel /></>} />
    <div className="toolbar">
      <Button icon="investigate" variant="primary" onClick={() => ask()}>Investigate agent</Button>
      <Button icon="assistant" onClick={() => ask()}>Ask assistant</Button>
      <Button icon="external" onClick={() => dialog(agent.provider + ' console', <Callout title="Console preview">This synthetic agent has no provider resource. Native surfaces are available from the operator workspace.</Callout>)}>Provider console</Button>
    </div>
    <Tabs values={detailTabs.map(id => subsectionNames[id])} value={subsectionNames[tab]}
      change={label => setSubsection(detailTabs.find(id => subsectionNames[id] === label))} />
    {tab === 'agent-operations' && <div className="split"><div className="stack">
      <Panel title="Identity and ownership"><Facts values={[
        ['Agent ID', <span className="mono">{agent.id}</span>], ['Accountable team', agent.owner], ['Provider', agent.provider],
        ['Model', agent.model], ['Application', <Navigate section="applications" record={agent.app}>{agent.app}</Navigate>],
        ['Runtime', agent.runtime + ' · ' + environment], ['Discovery source', agent.source], ['Last observed', agent.time + ' UTC'],
      ]} /></Panel>
      <Panel title="Assignments and investigations">
        {assignments.map(item => <RecordLink key={item.id} title={item.title} subtitle={item.id} section="work" record={item.id} status={item.status} icon="work" />)}
        {cases.map(view => <CaseLink key={view.id} view={view} />)}
        {!cases.length && !assignments.length && <p>Latest assignment checkpoint · {agent.time} UTC. {agent.assignment}.</p>}
      </Panel>
    </div><div className="stack">
      <Panel title="Current assignment"><h3>{agent.assignment}</h3><p>{agent.role} for {agent.app}. Operates inside the application’s approved evidence and assignment scope.</p>
        <div className="actions"><Navigate section="work" className="btn sm"><Icon name="work" size={16} />Review work</Navigate></div></Panel>
      {observations}
      <Panel title="Operational actions"><p>Prepare a scoped recommendation for independent operator review.</p>
        <div className="actions"><Button icon="security" variant="sm" onClick={prepare}>{status === 'Quarantined' ? 'Review reinstatement' : 'Recommend quarantine'}</Button></div></Panel>
    </div></div>}
    {tab === 'agent-capabilities' && <div className="twocol">
      <Panel title="Capabilities and MCP tools">
        <ul className="plainlist"><li><strong>Registered capabilities</strong><br />Inspect assigned work, read scoped evidence, propose an action.</li>
          <li><strong>Available MCP tools</strong><br /><span className="mono">registry.lookup · runtime.read · runbook.get</span></li>
          <li><strong>Decision authority</strong><br />Operational changes require an independent human decision.</li></ul>
      </Panel>
      <Panel title="Applicable policies">
        <RecordLink title="Consequential action authorization" subtitle="POL-007 · Revision 4 · Governance Engineering" section="knowledge" record="POL-007" status="Published" icon="security" />
        <RecordLink title="Runtime containment and recovery" subtitle="RB-012 · Revision 7 · Platform Reliability" section="knowledge" record="RB-012" status="Published" icon="book" />
      </Panel>
    </div>}
    {tab === 'agent-evidence' && <div className="split">
      <Panel title="Evidence provenance"><EvidenceRows ids={evidenceIds} /><ActualEvidenceBoundary /></Panel>
      <div className="stack">{observations}<Panel title="Usage and performance"><Facts values={[
        ['Last sample', agent.id === 'AG-005' ? '18,400 tokens' : '12 completed calls'],
        ['Comparison', agent.id === 'AG-005' ? '12,000-token task baseline' : '5-second probe deadline'],
        ['Sample channel', agent.p < 2 ? 'CloudWatch Omni' : 'Coding Agent Insights'], ['Capture', agent.time + ' UTC'],
      ]} /></Panel></div>
    </div>}
  </>
}
