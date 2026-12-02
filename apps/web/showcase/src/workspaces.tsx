import { useState } from 'react'
import { TimeChart, sessions } from '../../src/product/charts'
import { Badge, Box, Button, Callout, DataTable, Empty, Facts, Filter, Navigate, PageHeading, Panel, RecordButton, RecordLink, SimulationLabel, Tabs, Timeline, useProduct } from '../../src/product/components'
import { Connections, type Capability } from '../../src/product/connections'
import { Icon } from '../../src/product/icons'
import { useDemo } from './context'
import { agents, appDescriptions, appNames, documents, stages } from './fixtures'
import { applicationHealth } from './overview'
import { CaseLink, EvidenceRows, MissingRecord } from './records'
import { agentById, statusOf } from './simulation'

const dependencyNames = [
  ['AgentCore Gateway', 'Agent Registry', 'CloudWatch Omni'],
  ['AgentCore Gateway', 'Approved runbook store', 'CloudWatch Omni'],
  ['Policy decision service', 'Agent Registry', 'AgentCore Gateway'],
  ['Assignment transport', 'Approved runbook store', 'Coding Agent Insights'],
]

function DependencyMap({ name, index }: { name: string; index: number }) {
  const [active, setActive] = useState(0)
  const [selection, setSelection] = useState('All relationships')
  const labels = [name, ...dependencyNames[index]]
  const positions = [[28, 93], [227, 31], [227, 93], [227, 155]]
  return <div className="stack">
    <div className="toolbar"><Filter name="Relationship source" values={['All relationships', 'Declared dependencies', 'Observed telemetry']}
      value={selection} change={setSelection} /></div>
    <div className="map"><svg viewBox="0 0 435 225" role="group" aria-label={name + ' dependency map'}>
      {selection !== 'Observed telemetry' && <g stroke="var(--accent)" fill="none"><path d="M176 114H200V52H227m-51 62H227" strokeWidth="2" /></g>}
      {selection !== 'Declared dependencies' && <path d="M176 114H200V176H227" stroke="var(--blue)" strokeDasharray="5 5" strokeWidth="2" fill="none" />}
      {labels.map((label, id) => {
        const [x, y] = positions[id]
        return <g key={label} role="button" tabIndex={0} aria-label={label} aria-pressed={active === id} onClick={() => setActive(id)}
          onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setActive(id) } }}>
          <rect x={x} y={y} width={id ? 174 : 148} height="42" rx="8" fill={active === id ? 'var(--accent2)' : 'var(--surface)'}
            stroke={active === id ? 'var(--accent)' : 'var(--line)'} />
          <text x={x + (id ? 87 : 74)} y={y + 25} textAnchor="middle" fontSize={label.length > 20 ? 10 : 12} fontWeight="600" fill="var(--ink)">{label}</text>
        </g>
      })}
    </svg></div>
    <div className="maplegend"><span><i className="linekey" />Declared dependency</span><span><i className="linekey dashed" />Observed telemetry</span></div>
    <Callout title={labels[active]}>{active === 3 ? 'Synthetic telemetry relationship. Live forwarding is unavailable in this showcase.'
      : 'Application manifest · synthetic declared relationship.'}</Callout>
  </div>
}

export function Applications({ id }: { id?: string }) {
  const { state } = useDemo()
  const { workspace, environment, ask, dialog } = useProduct()
  const index = id ? appNames.indexOf(id) : -1
  if (id && index < 0) return <MissingRecord />
  if (id) {
    const related = agents.filter(agent => agent.app === id)
    const cases = state.investigations.filter(view => related.some(agent => agent.id === view.agent))
    return <>
      <PageHeading title={id} description={appDescriptions[index]} detail tools={<><Badge>{applicationHealth(state, id)}</Badge><Button icon="assistant" variant="sm" onClick={() => ask()}>Ask assistant</Button></>} />
      <div className="split"><div className="stack">
        <Panel title="Application dependencies"><DependencyMap name={id} index={index} /></Panel>
        <Panel title="Associated agents">{related.map(agent => <RecordLink key={agent.id} title={agent.name} subtitle={agent.role + ' · ' + agent.provider}
          section="agents" record={agent.id} status={statusOf(state, agent)} icon="agents" />)}</Panel>
      </div><div className="stack">
        <Panel title="Environment"><Facts values={[[ 'Workspace', workspace ], ['Environment', environment],
          ['Owner', related[0]?.owner], ['Provenance', 'Application manifest · simulated revision 18']]} /></Panel>
        <Panel title="CloudWatch Omni application map"><p>Provider-managed integration preview.</p><div className="actions">
          <Button icon="connect" variant="sm" onClick={() => dialog('CloudWatch Omni', <p>Trace forwarding and native map visibility remain unavailable in this showcase.</p>)}>Inspect map integration</Button>
        </div></Panel>
        <Panel title="Investigations">{cases.length ? cases.map(view => <CaseLink key={view.id} view={view} />) : <p>No associated investigations.</p>}</Panel>
      </div></div>
    </>
  }
  return <><PageHeading title="Applications" description="Health, agent ownership and dependencies across the portfolio." tools={<SimulationLabel />} />
    <div className="tilegrid">{appNames.map((name, appIndex) => <Navigate key={name} section="applications" record={name} className="panel tile">
      <div className="tiletop"><Box icon="apps" tone={['green', 'amber', 'blue', 'purple'][appIndex]} /><Badge>{applicationHealth(state, name)}</Badge></div>
      <strong>{name}</strong><p>{appDescriptions[appIndex]}</p>
      <Facts values={[[ 'Agents', agents.filter(agent => agent.app === name).length ],
        ['Open investigations', state.investigations.filter(view => agentById(view.agent)?.app === name && !['Closed', 'Verified'].includes(view.status)).length],
        ['Environment', environment], ['Dependencies', dependencyNames[appIndex].length]]} />
    </Navigate>)}</div>
  </>
}

export function Work({ id }: { id?: string }) {
  const { state } = useDemo()
  const { ask } = useProduct()
  const [view, setView] = useState('Board')
  if (id) {
    const item = state.work.find(row => row.id === id)
    const owner = item && agentById(item.agent)
    if (!item || !owner) return <MissingRecord />
    const request = state.approvals.find(row => row.id === item.request || (item.inv && row.investigation === item.inv))
    return <>
      <PageHeading title={item.title} description={item.id + ' · ' + owner.app} detail
        tools={<><Badge>{item.status}</Badge><Button icon="assistant" variant="sm" onClick={() => ask()}>Ask assistant</Button></>} />
      <div className="split"><div className="stack">
        <Panel title="Assignment"><Facts values={[[ 'Accountable team', owner.owner ], ['Assigned agent', <Navigate section="agents" record={owner.id}>{owner.name}</Navigate>],
          ['Stage', <Badge>{item.status}</Badge>], ['Application', <Navigate section="applications" record={owner.app}>{owner.app}</Navigate>],
          ['Investigation', item.inv ? <Navigate section="investigations" record={item.inv}>{item.inv}</Navigate> : 'Routine operational work'],
          ['Approval', request ? <Navigate section="approvals" record={request.id}>{request.id}</Navigate> : 'No decision requested']]} /></Panel>
        <Panel title="Decision history"><Timeline events={[
          ['10:00', 'Assignment created', `The application owner assigned this item to ${owner.name}.`],
          ['10:15', 'Work checkpoint', owner.owner + ' recorded the assignment scope.'],
          ...(request?.history.map(entry => [entry.slice(0, 5), 'Decision history', entry.slice(8)] as const) ?? []),
        ]} /></Panel>
      </div><Panel title="Related evidence"><EvidenceRows ids={[item.ev, ...(request?.verification ? [request.verification] : [])]} /></Panel></div>
    </>
  }
  return <><PageHeading title="Operational work" description="Agent assignments, investigation follow-ups and operator decisions."
    tools={<Tabs values={['Board', 'List']} value={view} change={setView} segment />} />
    {view === 'Board' ? <div className="board" aria-label="Work stage board">{stages.map(stage => {
      const rows = state.work.filter(item => item.status === stage)
      return <section className="lane" key={stage}><h3>{stage}<span className="count">{rows.length}</span></h3>
        {rows.map(item => <Navigate className="workcard" section="work" record={item.id} key={item.id}><span className="mono">{item.id}</span>
          <strong>{item.title}</strong><span className="meta">{agentById(item.agent)?.name}</span></Navigate>)}
      </section>
    })}</div> : <section className="panel">{state.work.map(item => <RecordLink key={item.id} title={item.title}
      subtitle={`${item.id} · ${agentById(item.agent)?.name}`} status={item.status} icon="work" section="work" record={item.id} />)}</section>}
  </>
}

const signals = {
  'Execution success': ['97.2%', 'successful executions', 'CloudWatch Omni', [99, 98.7, 99, 98.3, 99, 97.8, 97.4, 98.1, 96.7, 97.8, 97.2, 97.2]],
  'Session activity': ['42', 'sessions in latest bucket', 'Coding Agent Insights', sessions],
  'Error rate': ['2.8%', 'of observed executions', 'CloudWatch Omni', [1, 1.3, 1, 1.7, 1, 2.2, 2.6, 1.9, 3.3, 2.2, 2.8, 2.8]],
  'P95 latency': ['1.42 s', '95th percentile', 'CloudWatch Omni', [1.1, 1.15, 1.2, 1.24, 1.19, 1.15, 1.31, 1.29, 1.43, 1.4, 1.43, 1.42]],
  'Token usage': ['18.4k', 'context-agent tokens', 'Coding Agent Insights', [11, 11.5, 12.1, 12, 13, 15, 13.8, 14.5, 17, 18, 18.1, 18.4]],
  'Tool invocations': ['86', 'scoped MCP calls in latest bucket', 'AgentCore Gateway', [43, 54, 59, 62, 58, 60, 70, 72, 70, 82, 88, 86]],
  'Evaluation outcomes': ['23 / 24', 'governance fixtures passed', 'Application evaluation ledger', [18, 19, 20, 20, 21, 21, 22, 23, 23, 23, 23, 23]],
} satisfies Record<string, [string, string, string, number[]]>

export function Observability() {
  const { dialog } = useProduct()
  const [signal, setSignal] = useState<keyof typeof signals>('Execution success')
  const [value, unit, , points] = signals[signal]
  const select = (name: string) => { if (Object.hasOwn(signals, name)) setSignal(name as keyof typeof signals) }
  return <><PageHeading title="Observability" description="Execution health, consumption and provider-managed telemetry." tools={<SimulationLabel />} />
    <div className="stack">
      <section className="panel"><header className="panelhead"><div><h2>Agent execution signals</h2>
        <p className="meta">Application-owned summary · 24-hour observation window</p></div>
        <Filter name="Signal" values={Object.keys(signals)} value={signal} change={select} /></header>
        <div className="trendbox"><strong className="trendheading">{value}</strong><span className="trendunit">{unit}</span>
          <TimeChart values={points} unit={signal} /></div>
      </section>
      <div className="twocol"><Panel title="Signal inventory">{Object.entries(signals).map(([name, [value, , provider]]) =>
        <RecordButton key={name} title={name} subtitle={provider} status={value} icon="observe" tone="blue" onClick={() => select(name)} />)}</Panel>
      <div className="stack"><Panel title="Provider-managed observability">
        {['CloudWatch Omni', 'Coding Agent Insights', 'Quick analytics embed'].map(name =>
          <RecordButton key={name} title={name} subtitle="Provider-managed preview" status="Unavailable" icon="cloud"
            onClick={() => dialog(name, <p>Live access is unavailable in this anonymous workspace. Connection records show the current qualification state.</p>)} />)}
      </Panel><Panel title="Application dependencies"><RecordLink title="RUNOPS application map" subtitle="Declared links and simulated telemetry"
        section="applications" record="RUNOPS" icon="apps" /></Panel></div></div>
    </div>
  </>
}

const procedure = {
  'RB-012': ['Correlate the target identity with runtime and registry evidence.', 'Submit a quarantine proposal with exact target, revision, recovery plan and expiry.',
    'After human authorization, simulate containment and independently verify dispatch is paused.', 'Submit a separate reinstatement request after reviewing readiness.'],
  'POL-007': ['Bind the decision to one request, target, environment and revision.', 'Check the decision and expiry independently before execution.',
    'Invalidate a changed request and send it for a new decision.'],
}

export function Knowledge({ id }: { id?: string }) {
  const [category, setCategory] = useState('All materials')
  const { ask } = useProduct()
  if (id) {
    const doc = documents.find(document => document.id === id)
    if (!doc) return <MissingRecord />
    return <>
      <PageHeading title={doc.name} description={doc.id + ' · ' + doc.type} detail
        tools={<><Badge>{doc.status}</Badge><Button icon="assistant" variant="sm" onClick={() => ask()}>Discuss document</Button></>} />
      <div className="split"><Panel title="Operational reference"><article className="docbody"><p>{doc.body}</p>
        <h3>Operating procedure</h3><ol>{(procedure[doc.id as keyof typeof procedure] ?? [
          'Identify the application, target and approved revision.', 'Review the scoped evidence and declared capabilities.',
          'Record the outcome and its source for the operator.',
        ]).map(step => <li key={step}>{step}</li>)}</ol>
        <h3>Related reference</h3><Navigate section="knowledge" record={doc.id === 'POL-007' ? 'RB-012' : 'POL-007'}>
          {doc.id === 'POL-007' ? 'Runtime containment and recovery' : 'Consequential action authorization'}</Navigate>
      </article></Panel><div className="stack">
        <Panel title="Source provenance"><Facts values={[[ 'Owner', doc.owner ], ['Revision', doc.rev ], ['Publication', doc.status ], ['Classification', 'Simulated']]}/></Panel>
        <Panel title="Associated agents">{doc.agents.map(agent => <RecordLink key={agent} title={agentById(agent)?.name ?? agent}
          subtitle={agent} section="agents" record={agent} icon="agents" />)}</Panel>
      </div></div>
    </>
  }
  const choices = ['All materials', ...new Set(documents.map(item => item.type))]
  const rows = documents.filter(item => category === choices[0] || item.type === category)
  return <><PageHeading title="Knowledge" description="Approved operational context, ownership and publication history." tools={<SimulationLabel />} />
    <div className="toolbar"><Filter name="Material type" values={choices} value={category} change={setCategory} /></div>
    <div className="panel desktoplist"><DataTable headers={['Reference', 'Material', 'Owner', 'Revision', 'Publication']} rows={rows.map(doc => ({
      key: doc.id, cells: [<><Navigate section="knowledge" record={doc.id}>{doc.name}</Navigate><small>{doc.id} · operations/knowledge</small></>,
        doc.type, doc.owner, 'rev ' + doc.rev, <Badge>{doc.status}</Badge>],
    }))} /></div>
    <div className="panel mobilelist">{rows.map(doc => <RecordLink key={doc.id} title={doc.name} subtitle={doc.type + ' · ' + doc.id + '@' + doc.rev}
      section="knowledge" record={doc.id} status={doc.status} icon="book" />)}</div>
  </>
}

const publicCapabilities: Capability[] = [
  { name: 'Amazon Quick', classification: 'Simulated', detail: 'The public assistant runs as a local simulation. Native Quick requires the authorized workspace.', source: 'Showcase simulation' },
  { name: 'Bedrock Managed Agents', classification: 'Simulated', detail: 'The demonstration uses scoped session fixtures. The operator workspace retains qualified managed investigation records.', source: 'Showcase simulation' },
  { name: 'AgentCore Runtime', classification: 'Simulated', detail: 'The agent fleet uses local runtime fixtures.', source: 'Showcase simulation' },
  { name: 'AgentCore Gateway', classification: 'Simulated', detail: 'Scoped MCP tool results in the public journey come from fixtures.', source: 'Showcase simulation' },
  { name: 'Agent Registry', classification: 'Simulated', detail: 'The featured fleet inventory uses a fictional snapshot.', source: 'Showcase simulation' },
  { name: 'CloudWatch Omni', classification: 'Unavailable', detail: 'Authorized trace forwarding and trace visibility remain unverified.' },
  { name: 'Coding Agent Insights', classification: 'Simulated', detail: 'Public usage graphs are fictional. The operator workspace can show recorded verification evidence.', source: 'Showcase simulation' },
  { name: 'AWS Continuum', classification: 'Preview access pending', detail: 'Awaiting access for an authorized integration.' },
  { name: 'Agent Control Platform', classification: 'Not configured', detail: 'The showcase models authorization with local fixtures.' },
  { name: 'Governed Delivery Board', classification: 'Not configured', detail: 'Work items demonstrate the experience with local fixtures.' },
]

export function PublicConnections() {
  return <Connections records={publicCapabilities} />
}

export function Settings() {
  const { reset } = useDemo()
  const { theme, setTheme, workspace, environment, dialog, dismiss, go, notify } = useProduct()
  function confirmReset() {
    dialog('Reset this simulation?', <><p>Restore the initial demonstration for {workspace} / {environment}.</p>
      <div className="actions"><Button variant="primary" icon="refresh" onClick={() => { reset(); go({ section: 'overview' }); notify('Simulation reset.') }}>Reset simulation</Button>
        <Button onClick={dismiss}>Cancel</Button></div></>)
  }
  return <><PageHeading title="Settings" description="Operator preferences, account details and simulation controls." />
    <div className="twocol"><Panel title="Operator preferences">
      <RecordButton title="Appearance" subtitle={'Current theme · ' + theme} icon="sun" onClick={() => dialog('Appearance',
        <div className="menulist">{(['light', 'dark'] as const).map(value => <button key={value} type="button" aria-pressed={value === theme}
          onClick={() => { setTheme(value); dismiss() }}><Icon name="sun" size={16} />{value === 'light' ? 'Light' : 'Dark'}</button>)}</div>)} />
      <RecordButton title="Workspace" subtitle={workspace + ' · ' + environment} icon="workspace" onClick={() => dialog('Workspace', <p>Use the workspace and environment controls in the header to switch the demo scope.</p>)} />
      <RecordButton title="My profile" subtitle="Morgan Ellis · Platform Reliability" icon="user" onClick={() => dialog('My profile', <p>Morgan Ellis · Synthetic operator, Platform Reliability.</p>)} />
    </Panel><Panel title="Workspace controls">
      <RecordLink title="Connections" subtitle="Managed services and integration maturity" section="connections" icon="connect" />
      <RecordButton title="Demonstration journey" subtitle="Runtime evidence, independent enforcement and human authorization" icon="play" onClick={() => dialog('Demonstration journey',
        <><Timeline events={[
          ['01', 'Inspect the agent', 'Open RUNOPS Test Agent from Attention required.'],
          ['02', 'Ask the supervisor', 'Request an investigation in the contextual assistant.'],
          ['03', 'Review evidence', 'Inspect the managed session and MCP receipts.'],
          ['04', 'Challenge the boundary', 'Attempt without authorization and inspect independent denial.'],
          ['05', 'Make a decision', 'Review the exact target and approve the proposed revision.'],
          ['06', 'Verify the result', 'Simulate the authorized operation and verify its effect.'],
          ['07', 'Restore assignments', 'Request and independently verify reinstatement.'],
        ]} /><div className="actions"><Button variant="primary" icon="agents" onClick={() => go({ section: 'agents', record: 'AG-001' })}>Open test agent</Button>
          <Button icon="refresh" onClick={confirmReset}>Reset demo…</Button></div></>)} />
      <RecordButton title="Reset this simulation" subtitle={'Restore the initial fixture for ' + workspace + ' / ' + environment} icon="refresh" onClick={confirmReset} />
    </Panel></div>
  </>
}
