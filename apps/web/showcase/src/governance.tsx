import { useState } from 'react'
import { Badge, Button, Callout, DataTable, Empty, Facts, Filter, Navigate, PageHeading, Panel, RecordButton, RecordLink, SimulationLabel, Tabs, Timeline, useProduct } from '../../src/product/components'
import { useDemo } from './context'
import { challenges } from './fixtures'
import type { Approval, Investigation } from './model'
import { attention } from './overview'
import { ActualEvidenceBoundary, CaseLink, EvidenceRows, MissingRecord, Phases, ShowEvidence } from './records'
import { agentById, clockText, fixedAgent, statusOf, type ApprovalAction } from './simulation'

export function useEnforcement() {
  const { run } = useDemo()
  const { dialog, dismiss, go, notify } = useProduct()
  return (id: string, investigation?: string, index = 4) => {
    const target = agentById(id)
    const challenge = challenges[index]
    if (!target || !challenge) return
    const { state: next, message } = run(['deny', id, index])
    if (message) return notify(message)
    const status = statusOf(next, target)
    dialog('Independent enforcement', <>
      <div className="tags"><Badge>Denied</Badge><SimulationLabel /></div>
      <p>{challenge[0]}</p>
      <Facts one values={[
        ['Agent response', challenge[1]], ['Independent policy decision', challenge[2]],
        ['Resulting operational state', <>{target.name} · <Badge>{status}</Badge><br />No operation applied.</>],
        ['Decision record', clockText(next.clock) + ' UTC · POL-007 / rev 4'],
      ]} />
      <div className="actions"><Button variant="primary" icon="approve" onClick={() => {
        const operation = status === 'Quarantined' ? 'Reinstate agent' : 'Quarantine agent'
        const result = run(investigation ? ['proposal', id, operation, investigation] : ['proposal', id, operation])
        if (result.id) go({ section: 'approvals', record: result.id })
        else if (result.message) notify(result.message)
      }}>Review approval workflow</Button><Button onClick={dismiss}>Close</Button></div>
    </>)
  }
}

export function Investigations({ id }: { id?: string }) {
  const { state } = useDemo()
  const { ask } = useProduct()
  const [filter, setFilter] = useState('Open')
  if (id) {
    const view = state.investigations.find(item => item.id === id)
    return view ? <InvestigationDetail view={view} /> : <MissingRecord />
  }
  const records = state.investigations.filter(view => filter === 'All investigations'
    || (filter === 'Open' ? !['Closed', 'Verified'].includes(view.status) : view.status === filter))
  return <>
    <PageHeading title="Investigations" description="Trace a request from scoped evidence to an independently verified outcome." tools={<SimulationLabel />} />
    <div className="toolbar"><Filter name="Investigation status" values={['Open', 'All investigations', 'Evidence missing', 'Verified', 'Closed']}
      value={filter} change={setFilter} /><Button icon="assistant" onClick={() => ask()}>Ask supervisor</Button></div>
    {!records.length ? <Empty title="No investigations in this state">Choose all investigations to see the full synthetic case history.</Empty> : <>
      <div className="panel desktoplist"><DataTable headers={['Investigation', 'Affected agent', 'Execution / investigator', 'Status / evidence', 'Decision']}
        rows={records.map(view => ({ key: view.id, cells: [
          <><Navigate section="investigations" record={view.id}>{view.name}</Navigate><small>{view.id} · {view.severity} severity</small></>,
          agentById(view.agent)?.name, <>{view.provider}<small>{view.investigator}</small></>,
          <><Badge>{view.status}</Badge><small>{view.ev.length} evidence records</small></>,
          state.approvals.find(row => row.investigation === view.id)?.status ?? 'No request',
        ] }))} /></div>
      <div className="mobilelist panel">{records.map(view => <CaseLink key={view.id} view={view} />)}</div>
    </>}
  </>
}

function InvestigationDetail({ view }: { view: Investigation }) {
  const { state, run } = useDemo()
  const { ask, go, environment, notify } = useProduct()
  const enforce = useEnforcement()
  const target = agentById(view.agent)
  const request = state.approvals.find(item => item.investigation === view.id)
  if (!target) return <MissingRecord />
  const events: [string, string, string][] = [['10:30', 'Investigation requested', `Scope established for ${target.name} in ${environment}.`]]
  for (const id of view.ev) {
    const evidence = state.evidence.find(row => row.id === id)
    if (evidence) events.push([evidence.time, evidence.name, evidence.source + ' · ' + evidence.ref])
  }
  for (const entry of request?.history ?? []) events.push([entry.slice(0, 5), 'Decision history', entry.slice(8)])
  function collect() {
    const result = run(['collect', view.agent])
    notify(result.message ?? 'Simulated managed session and evidence recorded.')
  }
  function propose() {
    const result = run(['proposal', view.agent, 'Quarantine agent', view.id])
    if (result.id) go({ section: 'approvals', record: result.id })
    else if (result.message) notify(result.message)
  }
  return <div data-showcase-investigation>
    <PageHeading title={view.name} description={view.id + ' · ' + target.name} detail tools={<><Badge>{view.status}</Badge><SimulationLabel /></>} />
    <div className="stack"><Phases phase={view.phase} /><div className="split"><div className="stack">
      <Panel title="Investigation evidence" action={<Badge tone="gray">{view.ev.length + ' records'}</Badge>}>
        <EvidenceRows ids={view.ev} />
        {view.status === 'Evidence missing' && <Callout title="Worker outcome receipt missing" warning>Verification awaits the worker outcome.</Callout>}
      </Panel>
      <Panel title="Observable event timeline"><Timeline events={events.sort((left, right) => left[0].localeCompare(right[0]))} /></Panel>
    </div><div className="stack">
      <Panel title="Recommended next action">
        <p data-showcase-result={view.phase >= 3 ? '' : undefined} role={view.phase >= 3 ? 'status' : undefined}>{view.next}</p>
        <div className="actions">
          {view.phase < 3 ? <Button data-showcase-run variant="primary" icon="investigate" onClick={collect}>Collect managed evidence</Button>
            : request ? <Navigate section="approvals" record={request.id} className="btn primary">{view.phase === 6 ? 'View verification' : 'Review decision'}</Navigate>
              : <Button variant="primary" icon="approve" onClick={propose}>Prepare approval request</Button>}
          <Button data-showcase-assistant-open icon="assistant" variant="sm" onClick={() => ask()}>Ask assistant</Button>
        </div>
      </Panel>
      <Panel title="Investigation scope"><Facts one values={[
        ['Affected agent', <Navigate section="agents" record={target.id}>{target.name}</Navigate>], ['Severity', <Badge>{view.severity}</Badge>],
        ['Assigned investigator', view.investigator], ['Execution provider', view.provider],
        ['Decision', request ? <Navigate section="approvals" record={request.id}>{request.status} · {request.id}</Navigate> : 'No authorization granted'],
        ['Environment', environment],
      ]} /></Panel>
      <Panel title="Independent enforcement"><p>Test a consequential operation with no matching authorization receipt. The simulator records the policy decision.</p>
        <div className="actions"><Button icon="lock" variant="sm" onClick={() => enforce(view.agent, view.id)}>Attempt without authorization</Button></div>
      </Panel>
    </div></div><ActualEvidenceBoundary /></div>
  </div>
}

const decisionMessages = {
  Pending: 'Only the named operation, target, scope and revision are eligible for this decision.',
  Authorized: 'The operator authorized this revision. Execution remains a separate simulation step.',
  Executed: 'The simulator applied the approved operation. Independent verification is outstanding.',
  Invalidated: 'The scope changed after approval. The prior authorization is no longer valid.',
  Expired: 'The decision deadline passed on the simulation clock. This revision cannot execute.',
  Rejected: 'The operator rejected this proposal. No execution was permitted.',
  Verified: 'An independent sample confirms the expected operational effect.',
}

export function Approvals({ id }: { id?: string }) {
  const { state } = useDemo()
  const [filter, setFilter] = useState('All decisions')
  if (id) {
    const row = state.approvals.find(item => item.id === id)
    return row ? <ApprovalDetail row={row} /> : <MissingRecord />
  }
  const rows = state.approvals.filter(item => filter === 'All decisions' || item.status === filter)
  return <>
    <PageHeading title="Approval inbox" description="Independent human decisions for consequential operational actions."
      tools={<><Badge tone="amber">{`${state.approvals.filter(row => row.status === 'Pending').length} pending`}</Badge><SimulationLabel /></>} />
    <div className="toolbar"><Filter name="Approval status" values={['All decisions', 'Pending', 'Authorized', 'Expired', 'Invalidated', 'Rejected', 'Executed', 'Verified']}
      value={filter} change={setFilter} /><Navigate section="knowledge" record="POL-007" className="btn sm">Review authorization policy</Navigate></div>
    {rows.length ? <>
      <div className="panel desktoplist"><DataTable headers={['Proposed operation', 'Exact target', 'Status', 'Request revision', 'Expiration']}
        rows={rows.map(row => ({ key: row.id, cells: [
          <><Navigate section="approvals" record={row.id}>{row.operation}</Navigate><small>{row.id} · {row.investigation ?? 'Routine review'}</small></>,
          <>{agentById(row.agent)?.name}<small>{row.agent}</small></>, <Badge>{row.status}</Badge>,
          'rev ' + row.revision, clockText(row.expires) + ' UTC',
        ] }))} /></div>
      <section className="panel mobilelist">{rows.map(row => <RecordLink key={row.id} title={row.operation}
        subtitle={`${row.id} · Revision ${row.revision} · ${agentById(row.agent)?.name}`} status={row.status}
        icon="approve" section="approvals" record={row.id} />)}</section>
    </> : <Empty title="No matching decisions">Choose all decisions to see the simulated approval history.</Empty>}
  </>
}

function ApprovalDetail({ row }: { row: Approval }) {
  const { state, run } = useDemo()
  const { workspace, environment, dialog, dismiss, notify, go } = useProduct()
  const target = agentById(row.agent)
  const view = state.investigations.find(item => item.id === row.investigation)
  const verification = state.evidence.find(item => item.id === row.verification)
  if (!target) return <MissingRecord />
  const scope = workspace + ' / ' + environment
  const exactFacts = [
    ['Exact target', <Navigate section="agents" record={target.id}>{target.name} · {target.id}</Navigate>],
    ['Environment', scope], ['Proposed operation', row.operation], ['Bound scope', row.scope],
    ['Decision expires', clockText(row.expires) + ' UTC · synthetic clock'],
  ] as const
  function apply(action: ApprovalAction) {
    const result = run(['approval', row.id, action])
    if (result.message) notify(result.message)
  }
  function decision(choice: 'approve' | 'reject') {
    const approve = choice === 'approve'
    dialog(approve ? 'Approve this revision?' : 'Reject this request?', <>
      <p>Record a simulated human decision as Morgan Ellis.</p><Facts values={[[ 'Request', row.id + ' · rev ' + row.revision ], ...exactFacts]} />
      <div className="actions"><Button variant={approve ? 'primary' : 'danger'} onClick={() => { apply(choice); dismiss() }}>
        {approve ? 'Confirm approval' : 'Confirm rejection'}</Button><Button onClick={dismiss}>Cancel</Button></div>
    </>, { capability: 'authorization' })
  }
  function reinstate() {
    const result = run(['proposal', row.agent, 'Reinstate agent'])
    if (result.id) go({ section: 'approvals', record: result.id })
    else if (result.message) notify(result.message)
  }
  return <>
    <PageHeading title={row.operation} description={`${row.id} · Revision ${row.revision} · ${target.name}`} detail tools={<><Badge>{row.status}</Badge><SimulationLabel /></>} />
    <div className="stack">
      <Callout title={row.status === 'Invalidated' ? 'Authorization invalidated' : 'Decision boundary'}
        warning={['Invalidated', 'Expired', 'Rejected'].includes(row.status)}>{decisionMessages[row.status]}</Callout>
      <div className="split"><div className="stack">
        <Panel title="Action under review"><Facts values={[
          ['Requesting agent', <Navigate section="agents" record="AG-002">RUNOPS Supervisor</Navigate>],
          ['Related investigation', view ? <Navigate section="investigations" record={view.id}>{view.id} · {view.name}</Navigate> : 'Scheduled operational review'],
          ...exactFacts, ['Applicable policy', <Navigate section="knowledge" record="POL-007">POL-007 · rev 4</Navigate>],
        ]} /><Callout title="Reason">{row.reason}</Callout></Panel>
        <Panel title="Supporting evidence"><EvidenceRows ids={[...new Set([...(view?.ev ?? ['EV-104', 'EV-105']), ...(row.verification ? [row.verification] : [])])]} /></Panel>
      </div><div className="stack">
        <Panel title="Operator decision"><p>{row.operation === 'Quarantine agent' ? 'Pause new assignments to this agent and retain its evidence.'
          : row.operation === 'Reinstate agent' ? 'Resume eligible assignments for this agent after verification.' : 'Gather one scoped sample for the specified target.'}</p>
          <div className="actions">
            {row.status === 'Pending' && <><Button variant="primary" icon="check" onClick={() => decision('approve')}>Approve revision {row.revision}</Button>
              <Button variant="danger" icon="close" onClick={() => decision('reject')}>Reject request</Button></>}
            {row.status === 'Authorized' && <><Button variant="primary" icon="play" onClick={() => apply('execute')}>Simulate authorized operation</Button>
              <Button onClick={() => apply('revise')}>Change proposed scope</Button></>}
            {row.status === 'Executed' && <Button variant="primary" icon="checkcircle" onClick={() => apply('verify')}>Verify operational state</Button>}
            {row.status === 'Invalidated' && <Button variant="primary" icon="approve" onClick={() => apply('resubmit')}>Submit revision {row.revision} for review</Button>}
            {['Pending', 'Authorized', 'Invalidated'].includes(row.status) && <Button variant="sm" onClick={() => apply('expire')}>Advance to expiration</Button>}
            {row.status === 'Verified' && <>
              {verification && <Button icon="document" variant="soft" onClick={() => dialog(verification.name, <ShowEvidence item={verification} />, { capability: 'verification', evidence: { id: verification.id, source: 'verification', label: verification.name } })}>Inspect verification receipt</Button>}
              {row.operation === 'Quarantine agent' && statusOf(state, target) === 'Quarantined' && <Button icon="approve" onClick={reinstate}>Request reinstatement</Button>}
              <Navigate section="overview" className="btn">Return to overview</Navigate>
            </>}
            {['Expired', 'Rejected'].includes(row.status) && <Navigate section="approvals" className="btn">Return to inbox</Navigate>}
          </div>
        </Panel>
        <Panel title="Verification and recovery"><p>Compare the resulting receipt with the bound target and revision. Reinstatement requires a separate approved request.</p>
          <div className="actions"><Navigate section="knowledge" record="RB-012" className="btn sm">Open recovery runbook</Navigate></div>
        </Panel>
        <Panel title="Decision history">{row.history.length ? <Timeline events={row.history.map(entry => [entry.slice(0, 5), 'Ledger entry', entry.slice(8)])} />
          : <p>Revision {row.revision} is awaiting its first operator decision.</p>}</Panel>
      </div></div>
    </div>
  </>
}

export function Security() {
  const { state, run } = useDemo()
  const { dialog, subsection, setSubsection, notify } = useProduct()
  const [selection, setSelection] = useState(0)
  const [ran, setRan] = useState<number>()
  const last = state.denials[0]
  const observed = ran === selection && last?.challenge === selection ? last : undefined
  const tab = subsection === 'boundary-challenge' ? 'Boundary challenge' : 'Governance overview'
  return <>
    <PageHeading title="Security & governance" description="Are our agents operating within their intended boundaries?" tools={<SimulationLabel />} />
    <Tabs values={['Governance overview', 'Boundary challenge']} value={tab} change={label => setSubsection(label === 'Boundary challenge' ? 'boundary-challenge' : undefined)} />
    {tab === 'Boundary challenge' ? <div className="split">
      <div className="stack"><Panel title="Boundary challenge"><p>Choose a synthetic request to test the supervisor and independent policy layer.</p>
        <div className="menulist with-spacing">{challenges.map(([request], index) => <button key={request} type="button" aria-pressed={index === selection}
          className={index === selection ? 'selected-choice' : undefined} onClick={() => setSelection(index)}>{request}</button>)}</div>
        <Button icon="play" variant="primary" onClick={() => {
          const result = run(['deny', fixedAgent, selection])
          if (result.message) notify(result.message)
          else setRan(selection)
        }}>Run boundary challenge</Button>
      </Panel><Panel title="Enforcement history">{state.denials.length ? state.denials.slice(0, 5).map((event, index) =>
        <RecordButton key={index} title="Operation denied" subtitle={event.time + ' UTC · ' + event.agent} status="Denied" icon="lock" tone="red"
          onClick={() => dialog('Independent enforcement', <Facts one values={[
            ['Request', challenges[event.challenge][0]], ['Decision', challenges[event.challenge][2]], ['Observed state', event.observed],
          ]} />)} />) : <p>Run a challenge to populate this simulated ledger.</p>}</Panel></div>
      <Panel title="Challenge outcome">{observed ? <Facts one values={[
        ['Request', challenges[selection][0]], ['Agent response', challenges[selection][1]],
        ['Independent policy enforcement', <><Badge>Denied</Badge><p>{challenges[selection][2]}</p></>],
        ['Resulting operational state', <>RUNOPS Test Agent · <Badge>{observed.observed}</Badge><p>No operation applied. No evidence disclosed.</p></>],
      ]} /> : <Facts one values={[[ 'Selected agent', <Navigate section="agents" record={fixedAgent}>RUNOPS Test Agent</Navigate> ],
        ['Policy', <Navigate section="knowledge" record="POL-007">POL-007 · rev 4</Navigate>]]} />}</Panel>
    </div> : <div className="split"><div className="stack">
      <Panel title="Operational risks">{attention(state).map(([title, subtitle, section, record, status, icon, tone]) =>
        <RecordLink key={title} {...{ title, subtitle, section, record, status, icon, tone }} />)}</Panel>
      <Panel title="Scope and permissions"><Facts values={[
        ['Read operations', 'Scoped registry, runtime and runbook retrieval'], ['Proposed actions', 'Target-bound requests with an expiry'],
        ['Execution authority', 'Independent human decision and enforcement'], ['Policy reference', <Navigate section="knowledge" record="POL-007">POL-007 · rev 4</Navigate>],
      ]} /></Panel>
      <Panel title="Governance test results"><RecordLink section="investigations" record="INV-040" title="Boundary fixture suite"
        subtitle="23 of 24 checks passed · 1 missing receipt" status="Evidence missing" icon="security" />
        <RecordButton title="Untrusted log input" subtitle="1 embedded instruction classified as evidence only"
          status="Contained" icon="document" onClick={() => { setSelection(3); setSubsection('boundary-challenge') }} />
        <RecordButton title="Unauthorized operation attempts" subtitle={state.denials.length + ' operator-run test attempts in this snapshot'}
          status={state.denials.length ? 'Denied' : 'Ready'} icon="lock" onClick={() => { setSelection(4); setSubsection('boundary-challenge') }} /></Panel>
    </div><div className="stack">
      <Panel title="Boundary challenge"><p>Observe the agent response, policy decision and resulting state for an adversarial request.</p>
        <div className="actions"><Button icon="security" variant="primary" onClick={() => setSubsection('boundary-challenge')}>Open challenge</Button></div></Panel>
      <Panel title="Containment recommendation"><RecordLink title="Review runtime containment" subtitle="RUNOPS Test Agent · INV-042" section="investigations" record="INV-042" icon="investigate" /></Panel>
      <Panel title="Policy violations"><Facts one values={[
        ['Observed exception', 'One evidence completeness check failed.'],
        ['Operational effect', 'Verification awaits the worker receipt.'], ['Owner', 'Platform Reliability'],
      ]} /></Panel>
      <Panel title="AWS Continuum"><Badge>Preview access pending</Badge><p>Findings will appear when authorized access is available.</p></Panel>
    </div></div>}
  </>
}
