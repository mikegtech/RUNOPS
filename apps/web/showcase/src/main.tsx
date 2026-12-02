import { createHashHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider, useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Empty, Navigate, PageHeading, useProduct } from '../../src/product/components'
import { destinationName, isDestination, routePath, type ProductLocation } from '../../src/product/routes'
import { ProductShell } from '../../src/product/shell'
import type { HelpRecord } from '../../src/product/help/context'
import '../../src/product/product.css'
import { Agents } from './agents'
import { DemoAssistant } from './assistant'
import { DemoProvider, loadSimulation, recordName, searchRecords } from './context'
import { Approvals, Investigations, Security } from './governance'
import { Overview, attention } from './overview'
import { MissingRecord } from './records'
import { agentById, newSimulation } from './simulation'
import { Applications, DemonstrationJourney, Knowledge, Observability, PublicConnections, Settings, Work } from './workspaces'

const defaultLocation: ProductLocation = document.body.dataset.entry === 'incident'
  ? { section: 'investigations', record: 'INV-042' } : { section: 'overview' }

const providerKinds: HelpRecord[] = [
  { provider: 'bedrock-managed-agents', type: 'managed-agent', source: 'AWS Registry' },
  { provider: 'agentcore-runtime', type: 'runtime-agent', source: 'AWS Registry' },
  { provider: 'openai-codex', type: 'engineering-session', source: 'Application session' },
  { provider: 'claude-code', type: 'engineering-session', source: 'Application session' },
  { provider: 'claude-managed-agents', type: 'agent', source: 'Application session' },
  { provider: 'partner-runtime', type: 'agent', source: 'Application session' },
]

function currentLocation(path: string): ProductLocation | undefined {
  if (path === '/') return defaultLocation
  try {
    const [section, record, extra] = path.split('/').filter(Boolean).map(decodeURIComponent)
    if (!extra && isDestination(section)) return { section, record }
  } catch { /* Decode errors are unknown routes. */ }
}

function savedPreferences() {
  const initial = { workspace: 'Run team', environment: 'Production' }
  try {
    const value = JSON.parse(localStorage.getItem('runops.v1.showcase.preferences') ?? 'null')
    if (value && ['Run team', 'Reliability lab'].includes(value.workspace)
      && ['Production', 'Staging', 'Development'].includes(value.environment)) return value as typeof initial
  } catch { /* The showcase can start with default preferences. */ }
  return initial
}

function App() {
  const [preferences, setPreferences] = useState(savedPreferences)
  const scope = preferences.workspace + ' / ' + preferences.environment
  useEffect(() => {
    try { localStorage.setItem('runops.v1.showcase.preferences', JSON.stringify(preferences)) } catch { /* Session-only preferences. */ }
  }, [preferences])
  return <DemoScope key={scope} scope={scope} {...preferences}
    setWorkspace={workspace => setPreferences(previous => ({ ...previous, workspace }))}
    setEnvironment={environment => setPreferences(previous => ({ ...previous, environment }))} />
}

function DemoScope(props: { scope: string; workspace: string; environment: string; setWorkspace(value: string): void; setEnvironment(value: string): void }) {
  const { scope, ...workspace } = props
  const [state, setState] = useState(() => loadSimulation(scope))
  const [resetCount, setResetCount] = useState(0)
  const [paused, setPaused] = useState(false)
  const path = useRouterState({ select: current => current.location.pathname })
  const navigate = useNavigate()
  const location = currentLocation(path)
  const name = location && recordName(location, state)
  const agent = location?.section === 'agents' && location.record ? agentById(location.record) : undefined
  useEffect(() => {
    try { localStorage.setItem('runops.v1.simulation:' + scope, JSON.stringify(state)) } catch { /* Session-only records. */ }
  }, [state, scope])
  useEffect(() => {
    document.title = (name ?? (location ? destinationName(location.section) : 'Page unavailable')) + ' · RUNOPS — Enterprise Agent Operations V1.1'
  }, [name, path])
  return <DemoProvider value={{ state, setState, reset: () => { setState(newSimulation(scope)); setResetCount(value => value + 1) } }}>
    <ProductShell key={String(paused)} mode="showcase" location={location ?? { section: 'overview' }} recordName={name}
      helpRecord={agent ? providerKinds[agent.p] : undefined} demonstrationJourney={<DemonstrationJourney />}
      navigate={target => { void navigate({ to: routePath(target) }) }} url={target => '/#' + routePath(target)}
      search={query => searchRecords(query, state)} assistant={settings => <DemoAssistant key={resetCount} {...settings} />}
      notifications={attention(state).map(([name, description, section, record]) => ({ name, description, location: { section, record } }))}
      paused={paused} signOut={() => setPaused(true)} {...workspace}>{paused
        ? <><PageHeading title="Operator signed out" description="Your synthetic operator session has ended." />
          <Empty title="Demo workspace"><button className="btn primary" type="button" onClick={() => {
            setPaused(false)
            void navigate({ to: '/overview' })
          }}>Resume demo session</button></Empty></>
        : <Outlet />}</ProductShell>
  </DemoProvider>
}

function RouteContent() {
  const path = useRouterState({ select: current => current.location.pathname })
  const route = currentLocation(path)
  if (!route) return <UnknownPage />
  const { section, record } = route
  if (record && !['agents', 'applications', 'work', 'investigations', 'knowledge', 'approvals'].includes(section)) return <MissingRecord />
  switch (section) {
    case 'overview': return <Overview />
    case 'agents': return <Agents id={record} />
    case 'applications': return <Applications key={record} id={record} />
    case 'work': return <Work id={record} />
    case 'investigations': return <Investigations id={record} />
    case 'observability': return <Observability />
    case 'security': return <Security />
    case 'knowledge': return <Knowledge id={record} />
    case 'approvals': return <Approvals id={record} />
    case 'settings': return <Settings />
    case 'connections': return <PublicConnections />
    case 'assistant': return <AssistantPage />
  }
}

function AssistantPage() {
  const { ask } = useProduct()
  return <><PageHeading title="Assistant" description="Investigate this synthetic workspace with the RUNOPS Assistant." />
    <button type="button" className="btn primary" onClick={() => ask()}>Open RUNOPS Assistant</button></>
}

function UnknownPage() {
  return <><PageHeading title="Page unavailable" description="This route is unavailable in the RUNOPS workspace." />
    <Empty title="Open a workspace"><Navigate section="overview">Return to overview</Navigate></Empty></>
}

const root = createRootRoute({ component: App, notFoundComponent: UnknownPage })
const home = createRoute({ getParentRoute: () => root, path: '/', component: RouteContent })
const section = createRoute({ getParentRoute: () => root, path: '/$section', component: RouteContent })
const detail = createRoute({ getParentRoute: () => root, path: '/$section/$record', component: RouteContent })
const router = createRouter({ routeTree: root.addChildren([home, section, detail]), history: createHashHistory(), scrollRestoration: true })
const mount = document.getElementById('product-root')
if (!mount) throw new Error('RUNOPS product mount is missing.')
createRoot(mount).render(<RouterProvider router={router} />)
