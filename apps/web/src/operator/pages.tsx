import { useState, type FormEvent } from 'react'
import { scenarios, type InvestigationReservation, type Scenario, type SessionView } from '../experience'
import { Badge, Button, Callout, Empty, Facts, Navigate, PageHeading, Panel, RecordButton, RecordLink, SimulationLabel, useProduct } from '../product/components'
import { Connections } from '../product/connections'
import { destinationName, type ProductLocation } from '../product/routes'
import type { WorkspaceInvestigation, WorkspaceView } from '../workspace'
import { experienceRequest } from './session'

const sources = {
  registry: 'Agent Registry',
  cloudwatch: 'CloudWatch',
  knowledge: 'Runbook',
  runtime_probe: 'Runtime health probe',
  coding_agent_insights: 'CloudWatch Coding Agent Insights query',
}
const registry = 'https://console.aws.amazon.com/agent-registry/home?region=us-east-1'
const omni = 'https://console.aws.amazon.com/cloudwatch/home#settings:/omni'
const open = (label: string, href: string) => <a href={href} target="_blank" rel="noopener noreferrer">{label}</a>
const utc = (value: string) => new Date(value).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
const sourceOf = (view: WorkspaceInvestigation) => view.source === 'retained_live_bma'
  ? 'Recorded and independently verified' : view.source === 'managed_bma' ? 'Live observation' : 'Unavailable'

type SignedSession = Extract<SessionView, { signedIn: true }>

export function OperatorPages({ location, session }: { location: ProductLocation; session: SignedSession }) {
  const { section, record } = location
  const { workspace } = session
  const { ask, theme, showAppearance } = useProduct()
  if (record && !['agents', 'investigations', 'applications', 'knowledge'].includes(section)) return <UnavailableRecord section={section} />
  switch (section) {
    case 'agents': {
      if (record && record !== 'scoped-workload') return <UnavailableRecord section={section} />
      return <><PageHeading title={record ? 'Dedicated workload' : 'Agent fleet'} detail={Boolean(record)}
        description="Scoped Registry, runtime and engineering observations." />
        {!record && <div className="panel">
          <RecordLink title="Dedicated workload" subtitle="Scoped Runtime and Registry receipts" section="agents" record="scoped-workload" icon="agents" />
        </div>}
        <Fleet workspace={workspace} />
        <div className="actions"><Button icon="assistant" onClick={() => ask()}>Ask assistant</Button></div>
      </>
    }
    case 'applications':
      if (record && record !== 'RUNOPS') return <UnavailableRecord section={section} />
      return <><PageHeading title={record ? 'RUNOPS' : 'Applications'} description="Verified application records in this workspace." detail={Boolean(record)} />
        <Panel title={record ? 'Application evidence' : 'Application inventory'}>
          {record ? <><RecordLink title="Dedicated workload" subtitle="Fleet and runtime evidence" section="agents" record="scoped-workload" icon="agents" />
            <RecordLink title="Connections" subtitle="Managed service readiness" section="connections" icon="connect" />
            <Callout title="Application topology unavailable">CloudWatch Omni collection and topology visibility remain unverified.</Callout>
          </> : <RecordLink title="RUNOPS" subtitle="Agent operations and governed evidence" section="applications" record="RUNOPS" icon="apps" />}
        </Panel></>
    case 'work':
      return <><PageHeading title="Operational work" description="Assignments and investigation follow-ups." />
        <Empty title="Work transport is not configured">Investigation status remains available in the scoped workspace.</Empty></>
    case 'investigations':
      return <OperatorInvestigations session={session} record={record} />
    case 'observability':
      return <><PageHeading title="Observability" description="Scoped runtime health and engineering telemetry." />
        <Fleet workspace={workspace} /><Panel title="Provider-managed observability">
          <Callout title="CloudWatch Omni trace forwarding unavailable">Native trace visibility remains unverified.</Callout>
          <div className="actions">{open('Open CloudWatch Omni settings', omni)}</div></Panel></>
    case 'security':
      return <><PageHeading title="Security & governance" description="Authorization and independent evidence boundaries." />
        <Panel title="Operational authority"><Facts values={[
          ['Current access', 'Read-only'], ['Controls', 'Unavailable'], ['Required scope', 'Exact owner, target and authorized operation'],
          ['Continuum', <Badge>Preview access pending</Badge>],
        ]} /></Panel></>
    case 'knowledge': {
      const rows = [...new Map([workspace?.investigation, workspace?.retainedInvestigation].flatMap(view => view?.view.evidence ?? [])
        .filter(item => item.source === 'knowledge').map(item => [item.evidenceId, item])).values()]
      const evidence = rows.find(item => item.evidenceId === record)
      if (record && !evidence) return <UnavailableRecord section={section} />
      return <><PageHeading title={record ? 'Approved knowledge receipt' : 'Knowledge'} description="Owner-scoped, versioned knowledge observations." detail={Boolean(record)} />
        <Panel title={evidence ? 'Source provenance' : 'Approved operational references'}>{evidence ? <Facts one values={[
          ['Summary', evidence.summary], ['Source', sources.knowledge], ['Revision', evidence.sourceRevision ?? 'Unavailable'], ['Observed', utc(evidence.observedAt)],
        ]} /> : rows.map(item => <RecordLink key={item.evidenceId} section="knowledge" record={item.evidenceId} title={item.summary}
          subtitle={(item.sourceRevision ? item.sourceRevision + ' · ' : '') + utc(item.observedAt)} icon="book" />)}
          {!rows.length && <p>No scoped knowledge receipt is available.</p>}</Panel></>
    }
    case 'approvals':
      return <><PageHeading title="Approval inbox" description="Independent human decisions for consequential operations." />
        <Empty title="Operational approvals are unavailable">This workspace provides read-only evidence.</Empty></>
    case 'assistant':
      return <><PageHeading title="Assistant" description="Use the authorized Amazon Quick workspace." />
        <Button icon="assistant" variant="primary" onClick={() => ask()}>Open RUNOPS Assistant</Button></>
    case 'connections':
      return <Connections />
    case 'settings':
      return <><PageHeading title="Settings" description="Operator preferences and integration status." />
        <div className="twocol"><Panel title="Operator preferences">
          <RecordButton title="Appearance" subtitle={'Current theme · ' + theme} icon="sun" onClick={showAppearance} />
        </Panel><Panel title="Workspace controls"><RecordLink title="Connections" subtitle="Managed services and integration maturity" section="connections" icon="connect" /></Panel></div></>
    case 'overview':
      return <UnavailableRecord section={section} />
  }
}

function Fleet({ workspace }: { workspace?: WorkspaceView }) {
  return <Panel title="Fleet observations" action={open('Open AWS Agent Registry', registry)}>
    {workspace?.fleet.length ? <div className="stack">{workspace.fleet.map((receipt, index) => <section className="fleet-receipt" key={index}>
      <h3>{sources[receipt.source]}</h3><Badge>Recorded and independently verified</Badge>
      {receipt.source === 'coding_agent_insights' ? <><p>{receipt.role} · Assigned to {receipt.assignment}</p>
        <p>{receipt.verifiedSeries} positive token series independently verified.</p></>
        : <><p>{receipt.summary}</p><Badge>{receipt.state}</Badge></>}
      <p className="meta"><time dateTime={receipt.observedAt}>{utc(receipt.observedAt)}</time></p>
    </section>)}</div> : <p>No scoped fleet observations are available.</p>}
  </Panel>
}

function UnavailableRecord({ section }: { section: ProductLocation['section'] }) {
  return <><PageHeading title="Record unavailable" description="The requested record is unavailable in this workspace." />
    <Empty title="Choose a workspace record"><Navigate section={section}>Back to {destinationName(section)}</Navigate></Empty></>
}

function OperatorInvestigations({ session, record }: { session: SignedSession; record?: string }) {
  const { ask } = useProduct()
  const workspace = session.workspace
  if (session.preview) return <PreviewReservations initial={session.investigations} />
  if (session.hosted) {
    const ids = workspace?.assignedInvestigationIds ?? []
    const selected = workspace?.investigation
    if (record && !ids.includes(record)) return <UnavailableRecord section="investigations" />
    if (record) return <>
      <PageHeading title={`Investigation ${record}`} description="Review the assigned investigation and its evidence." detail
        tools={workspace?.guidedRead && selected?.view.investigationId === record
          ? <Button icon="assistant" onClick={() => ask()}>Ask about this investigation</Button> : undefined} />
      {selected?.view.investigationId === record ? <InvestigationPanel investigation={selected} />
        : <p role="status">Investigation evidence is unavailable or still loading.</p>}
    </>
    return <><PageHeading title="Investigations" description="Choose an investigation assigned to you." />
      <Panel title="Assigned investigations">{ids.length ? ids.map(id => <RecordLink key={id} section="investigations" record={id}
        title={id} subtitle="Open investigation" icon="investigate" />) : <p>No investigations are assigned to you.</p>}</Panel>
    </>
  }
  if (record && record !== workspace?.investigation?.view.investigationId) return <UnavailableRecord section="investigations" />
  return <><PageHeading title={record ? 'Scoped investigation' : 'Investigations'} description="Owner-bound managed evidence and recommendations."
    detail={Boolean(record)} tools={<Button icon="assistant" onClick={() => ask()}>Ask assistant</Button>} />
    {workspace?.investigation ? <div className="stack">
      <InvestigationPanel investigation={workspace.investigation} />
      {workspace.retainedInvestigation && <InvestigationPanel investigation={workspace.retainedInvestigation} />}
    </div> : <Empty title="Investigation evidence unavailable">No owner-scoped receipt is available for this session.</Empty>}
  </>
}

function InvestigationPanel({ investigation }: { investigation: WorkspaceInvestigation }) {
  const { source, view, execution, observedAt } = investigation
  const { dialog } = useProduct()
  const title = source === 'retained_live_bma' ? 'Retained managed-agent evidence'
    : source === 'managed_bma' ? 'Managed investigation evidence' : 'Managed investigation status'
  return <Panel title={title} action={<Badge>{sourceOf(investigation)}</Badge>}>
    <div className="tags"><Badge>{view.status.replaceAll('_', ' ')}</Badge><span className="mono">{view.investigationId}</span></div>
    {observedAt && <p className="meta">{source === 'retained_live_bma' ? 'Retained live BMA receipt' : 'Fresh managed investigation'} · <time dateTime={observedAt}>{observedAt}</time></p>}
    {source !== 'unavailable' && <Facts values={[[ 'Provider', 'Bedrock Managed Agents' ], ['Model', 'openai.gpt-5.6-luna']]} />}
    {execution === 'accepted' && <p>The managed investigation is queued.</p>}
    {execution === 'collecting' && <p>The managed agent is collecting evidence.</p>}
    {execution === 'uncertain' && <Callout title="Managed outcome uncertain" warning>The original attempt is held for reconciliation.</Callout>}
    {execution === 'expired' && <p>The investigation expired before it started.</p>}
    {source === 'unavailable' && !execution && <p>Verified investigation evidence is unavailable.</p>}
    {view.recommendation && <Callout title="RUNOPS recommendation summary · Advisory">{view.recommendation.explanation}</Callout>}
    {view.evidence.map(item => <RecordButton key={item.evidenceId} title={sources[item.source]}
      subtitle={item.summary + ' · ' + item.observedAt} tone="blue" onClick={() => dialog(sources[item.source],
        <Facts one values={[[ 'Evidence', item.summary ], ['Observed', <time dateTime={item.observedAt}>{item.observedAt}</time>], ['Source revision', item.sourceRevision ?? 'Unavailable']]} />,
        { evidence: { id: item.evidenceId, source: item.source, label: sources[item.source] } })} />)}
  </Panel>
}

function PreviewReservations({ initial }: { initial: InvestigationReservation[] }) {
  const [records, setRecords] = useState(initial)
  const [scenario, setScenario] = useState<Scenario>('availability')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function reserve(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const record = await experienceRequest<InvestigationReservation>({ action: 'reserve', scenario })
      setRecords(previous => [record, ...previous].slice(0, 50))
      setMessage('Synthetic investigation reserved for this preview session.')
    } catch {
      setMessage('The local reservation was unavailable.')
    } finally {
      setBusy(false)
    }
  }
  return <><PageHeading title="Investigations" description="Local synthetic reservations." tools={<SimulationLabel />} />
    <Panel title="Local preview"><form className="operator-access" onSubmit={reserve}>
      <label htmlFor="operator-scenario">Synthetic prompt</label>
      <select id="operator-scenario" value={scenario} onChange={event => setScenario(event.currentTarget.value as Scenario)}>
        {Object.entries(scenarios).map(([key, value]) => <option value={key} key={key}>{value.title}</option>)}
      </select>
      <p>{scenarios[scenario].question}</p>
      <Button type="submit" variant="primary" disabled={busy}>Reserve investigation</Button>
      {message && <p role="status">{message}</p>}
    </form></Panel><Panel title="Reservations">{records.length ? <div className="stack">{records.map(record => <div key={record.investigationId}>
      <strong>{scenarios[record.scenario].title}</strong><p className="meta">{record.investigationId} · {utc(record.createdAt)}</p>
    </div>)}</div> : <p>No investigations yet.</p>}</Panel>
  </>
}
