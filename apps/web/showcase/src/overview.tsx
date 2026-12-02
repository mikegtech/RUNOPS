import { useEffect, useState } from 'react'
import { FleetHealth, Spark, TimeChart, TopologyArt, sessions, weekSessions } from '../../src/product/charts'
import { Badge, Box, Button, Filter, Navigate, PageHeading, SimulationLabel, useProduct } from '../../src/product/components'
import { Icon, type IconName } from '../../src/product/icons'
import type { Destination } from '../../src/product/routes'
import { useDemo } from './context'
import { agents, appNames, prompts } from './fixtures'
import type { Simulation } from './model'
import { activeInvestigations, advanceClock, clockText, pendingApprovals, statusOf } from './simulation'

export function applicationHealth(state: Simulation, name: string) {
  return agents.some(agent => agent.app === name && statusOf(state, agent) !== 'Healthy') ? 'Watch' : 'Healthy'
}

type Attention = [string, string, Destination, string | undefined, string, IconName, string]
export function attention(state: Simulation): Attention[] {
  const items: Attention[] = []
  if (statusOf(state, agents[0]) === 'Degraded') items.push(['Runtime probe failures', 'RUNOPS Test Agent · 3 timeouts in 12 probes', 'agents', 'AG-001', 'High', 'pulse', 'red'])
  if (pendingApprovals(state).length) items.push(['Operational approvals pending', `${pendingApprovals(state).length} actions need an operator decision`, 'approvals', undefined, 'Review', 'approve', 'amber'])
  if (statusOf(state, agents[4]) === 'Degraded') items.push(['Unusual token usage', 'RUNOPS Context Engineer · 53% above baseline', 'investigations', 'INV-041', 'Medium', 'trend', 'blue'])
  return items
}

function Metric({ title, value, description, to, name, tone, values, color, bars }: {
  title: string; value: number; description: string; to: Destination; name: IconName; tone: string; values: number[]; color: string; bars?: boolean
}) {
  return <Navigate section={to} className="metric"><span className="metrictop"><span className={`micon tone-${tone}`}>
    <Icon name={name} size={16} /></span>{title}</span><span className="metricbody">
    <strong className="metricvalue">{value}</strong><Spark values={values} color={color} bars={bars} />
  </span><span className="metricfoot">{description}</span></Navigate>
}

const activity = [
  ['10:42', 'Supervisor reconciled fleet inventory', 'RUNOPS Supervisor · Agent Registry', 'agents', 'AG-002'],
  ['10:41', 'Runtime probe timed out', 'RUNOPS Test Agent · CloudWatch Omni', 'investigations', 'INV-042'],
  ['10:39', 'Incident evidence indexed', 'PROMPTLOCK Incident Investigator · Gateway', 'investigations', 'INV-039'],
] as const

export function Overview() {
  const { state, setState } = useDemo()
  const { ask, dialog, environment, go } = useProduct()
  const [period, setPeriod] = useState('24 hours')
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 700px)').matches)
  useEffect(() => {
    const query = window.matchMedia('(max-width: 700px)')
    const sync = () => setMobile(query.matches)
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])
  const items = attention(state)
  const groups = ['Healthy', 'Degraded', 'Offline', 'Quarantined'].map(status => ({
    status, value: agents.filter(row => statusOf(state, row) === status).length,
  }))
  const healthy = groups[0].value
  const appWatch = appNames.filter(name => applicationHealth(state, name) !== 'Healthy').length
  const active = activeInvestigations(state)
  const series = period === '24 hours' ? sessions : weekSessions
  function snapshot(current: Simulation) {
    dialog('Snapshot clock', <>
      <p>December 2, 2026 · {clockText(current.clock)} UTC · {environment}</p>
      <div className="actions">
        <Button variant="sm" icon="clock" onClick={() => {
          const advanced = advanceClock(current, 60)
          setState(advanced)
          snapshot(advanced)
        }}>Advance demo clock 60 min</Button>
        <Button variant="sm" icon="play" onClick={() => go({ section: 'settings' })}>Demo walkthrough</Button>
      </div>
    </>)
  }
  return <>
    <PageHeading title="Operations overview" description="Your entire agent environment, in one workspace." overview
      tools={<><SimulationLabel /><Button variant="sm" icon="calendar" className="datecontrol" onClick={() => snapshot(state)}>Dec 2, 2026</Button></>} />
    <section className="hero">
      <TopologyArt /><div className="hero-k"><Icon name="assistant" size={16} />RUNOPS ASSISTANT</div>
      <h2><button type="button" data-showcase-assistant-open onClick={() => ask()}>What would you like to investigate?</button></h2>
      <div className="hero-prompts">
        <button type="button" onClick={() => ask(prompts[0])}><Icon name="agents" size={14} /> Agents needing attention</button>
        <button type="button" onClick={() => ask(prompts[1])}><Icon name="pulse" size={14} /> Runtime failures</button>
        <button type="button" onClick={() => ask(prompts[3])}><Icon name="approve" size={14} /> Pending approvals</button>
        <button type="button" onClick={() => ask()} aria-label="More assistant prompts"><Icon name="more" size={14} /></button>
      </div>
    </section>
    <div className="sectionline"><h2>Operating summary</h2><span className="summarytime"><Icon name="clock" size={13} /> Snapshot {clockText(state.clock)} UTC</span></div>
    <div className="metricrow">
      <Metric title="Agent fleet" value={agents.length} description={healthy + ' healthy agents'} to="agents" name="agents" tone="green"
        values={[17, 17, 18, 18, 18, 20, 20, 21, 21, 21, 22, 22, 24, 24]} color="#558e76" />
      <Metric title="Applications" value={appNames.length} description={`${appNames.length - appWatch} healthy · ${appWatch} on watch`} to="applications"
        name="apps" tone="blue" values={[2, 2, 2, 2, 3, 3, 3, 3, 3, 4, 4, 4, 4]} color="#7899b5" />
      <Metric title="Active investigations" value={active.length} description={active.filter(row => row.status === 'Evidence missing').length + ' awaiting evidence'}
        to="investigations" name="investigate" tone="purple" values={[1, 1, 2, 3, 2, 2, 3, 4, 4, 3, 3, 3]} color="#9889b3" />
      <Metric title="Pending approvals" value={pendingApprovals(state).length} description="Human authorization" to="approvals" name="approve" tone="amber"
        values={[1, 1, 2, 2, 3, 2, 1, 1, 2, 2, 2, 2]} color="#c29950" bars />
    </div>
    <div className="overviewgrid">
      <section className="panel"><header className="panelhead"><h2>Attention required <span className="count">{items.length}</span></h2>
        <Navigate section="security" className="textbtn">View risks</Navigate></header>
        {items.map(([title, sub, to, id, status, icon, tone]) => <Navigate key={title} section={to} record={id} className="attention-row">
          <Box icon={icon} tone={tone} /><span className="rowcopy"><strong>{title}</strong><small>{sub}</small></span>
          <Badge>{status}</Badge><span className="chevron"><Icon name="chev" size={13} /></span>
        </Navigate>)}
      </section>
      <section className="panel"><header className="panelhead"><h2>Fleet health</h2><Navigate section="agents" className="textbtn">View fleet</Navigate></header>
        <FleetHealth groups={groups} count={agents.length} />
        <div className="healthfoot"><Icon name="signal" size={15} />{Math.round(healthy / agents.length * 100)}% of agents report healthy</div>
      </section>
    </div>
    <div className="overviewgrid">
      <section className="panel"><header className="panelhead"><div><h2>Execution volume</h2><p className="meta">Managed and engineering sessions</p></div>
        <Filter name="Trend interval" values={['24 hours', '7 days']} value={period} change={setPeriod} /></header>
        <div className="trendbox"><strong className="trendheading">{series.reduce((sum, value) => sum + value, 0).toLocaleString('en-US')}</strong>
          <span className="trendunit">sessions</span><TimeChart values={series} unit="Sessions" /></div>
      </section>
      <section className="panel"><header className="panelhead"><h2>Recent activity</h2>
        <button className="textbtn" type="button" onClick={() => dialog('Recent activity', <Activity />)}>View activity</button></header><Activity />
      </section>
    </div>
    <section className="panel servicebar">
      <Box icon="connect" /><div className="rowcopy"><strong>Managed-service connections</strong>
        <small>Service maturity and evidence · AWS Continuum preview pending</small></div>
      <Navigate section="connections" className="textbtn">Manage connections</Navigate>
      {!mobile && <a className="textbtn showcase-incident-entry desktop-incident-entry" href="/demo/incident" data-showcase-incident-link>Incident demonstration</a>}
    </section>
  </>
}

function Activity() {
  return <div className="feed">{activity.map(([time, title, sub, to, id]) => <Navigate key={title} section={to} record={id} className="feedrow">
    <Box icon="observe" tone="gray" /><span className="rowcopy"><strong>{title}</strong><small>{sub}</small></span><span className="mono">{time}</span>
  </Navigate>)}</div>
}
