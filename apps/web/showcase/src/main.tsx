import { createHashHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider, useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Callout, Empty, Navigate, PageHeading, useProduct } from '../../src/product/components'
import { destinationName, isDestination, routePath, type ProductLocation, type Theme } from '../../src/product/routes'
import { ProductShell } from '../../src/product/shell'
import '../../src/product/product.css'
import { Agents } from './agents'
import { DemoAssistant } from './assistant'
import { DemoProvider, recordName, searchRecords, type DemoContext } from './context'
import { decodeCheckpoint, encodeCheckpoint, isDemoEnvironment, isDemoWorkspace, maxSavedSteps, restoreSimulations, type DemoCheckpoint } from './checkpoint'
import { Approvals, Investigations, Security } from './governance'
import { Overview, attention } from './overview'
import { MissingRecord } from './records'
import { newSimulation, runSimulationCommand } from './simulation'
import { demoScreenContext } from './screen-context'
import { Applications, DemonstrationJourney, Knowledge, Observability, PublicConnections, Settings, Work } from './workspaces'

const defaultLocation: ProductLocation = document.body.dataset.entry === 'incident'
  ? { section: 'investigations', record: 'INV-042' } : { section: 'overview' }
const demoUser = 'Morgan Ellis'
const browserHistory = createHashHistory()

function currentLocation(path: string): ProductLocation | undefined {
  if (path === '/') return defaultLocation
  try {
    const [section, record, extra] = path.split('/').filter(Boolean).map(decodeURIComponent)
    if (!extra && isDestination(section)) return { section, record }
  } catch { /* Decode errors are unknown routes. */ }
}

function App() {
  const [saved, setSaved] = useState(() => {
    const checkpoint = decodeCheckpoint(browserHistory.location.hash.slice(1))
    return { checkpoint, simulations: restoreSimulations(checkpoint) }
  })
  const latest = useRef(saved)
  const [restored, setRestored] = useState(0)
  const { workspace, environment, theme } = saved.checkpoint
  const scope = workspace + ' / ' + environment
  const initialScenario = useMemo(() => newSimulation(scope), [scope])
  const fragment = encodeCheckpoint(saved.checkpoint)
  const limitReached = atStepLimit(saved.checkpoint)
  useLayoutEffect(() => browserHistory.subscribe(({ location }) => {
    const incoming = location.hash.slice(1)
    const current = encodeCheckpoint(latest.current.checkpoint)
    if (incoming === current) return
    const checkpoint = decodeCheckpoint(incoming)
    if (encodeCheckpoint(checkpoint) === current) return
    latest.current = { checkpoint, simulations: restoreSimulations(checkpoint) }
    setSaved(latest.current)
    setRestored(count => count + 1)
  }), [])

  function save(checkpoint: DemoCheckpoint, simulations = latest.current.simulations) {
    latest.current = { checkpoint, simulations }
    setSaved(latest.current)
    // Only a local change updates the current history entry. Incoming URLs are read by the subscriber.
    const { pathname, search, hash, state } = browserHistory.location
    const updated = fragmentSuffix(encodeCheckpoint(checkpoint))
    if (updated !== hash) browserHistory.replace(pathname + search + updated, state)
  }

  const run: DemoContext['run'] = command => {
    const { checkpoint, simulations } = latest.current
    const state = simulations[scope] ?? initialScenario
    if (atStepLimit(checkpoint)) return { state, message: 'Reset a demo workspace to save more simulation steps.' }
    const result = runSimulationCommand(state, scope, command)
    if (result.state !== state) save({ ...checkpoint, commands: {
      ...checkpoint.commands, [scope]: [...(checkpoint.commands[scope] ?? []), command],
    } }, { ...simulations, [scope]: result.state })
    return result
  }

  function reset() {
    const { checkpoint, simulations } = latest.current
    const commands = { ...checkpoint.commands }
    const next = { ...simulations }
    delete commands[scope]
    delete next[scope]
    save({ ...checkpoint, commands }, next)
  }

  return <DemoScope key={scope + ':' + restored} workspace={workspace} environment={environment} theme={theme} fragment={fragment} limitReached={limitReached}
    latestFragment={() => encodeCheckpoint(latest.current.checkpoint)}
    onTheme={value => save({ ...latest.current.checkpoint, theme: value })}
    state={saved.simulations[scope] ?? initialScenario} run={run} reset={reset}
    setWorkspace={value => { if (isDemoWorkspace(value)) save({ ...latest.current.checkpoint, workspace: value }) }}
    setEnvironment={value => { if (isDemoEnvironment(value)) save({ ...latest.current.checkpoint, environment: value }) }} />
}

function fragmentSuffix(fragment: string) {
  return fragment ? '#' + fragment : ''
}

function atStepLimit(checkpoint: DemoCheckpoint) {
  return Object.values(checkpoint.commands).reduce((count, commands) => count + commands.length, 0) >= maxSavedSteps
}

function DemoScope(props: Omit<DemoContext, 'incidentHref'> & { workspace: string; environment: string; setWorkspace(value: string): void; setEnvironment(value: string): void;
  theme: Theme; onTheme(value: Theme): void; fragment: string; latestFragment(): string; limitReached: boolean }) {
  const { state, run, reset, fragment, latestFragment, limitReached, ...workspace } = props
  const [resetCount, setResetCount] = useState(0)
  const [paused, setPaused] = useState(false)
  const path = useRouterState({ select: current => current.location.pathname })
  const navigate = useNavigate()
  const incidentHref = '/demo/incident' + (fragment ? '#/' + fragmentSuffix(fragment) : '')
  const navigateTo = (to: string) => { void navigate({ to, hash: latestFragment, hashScrollIntoView: false }) }
  const location = currentLocation(path)
  const name = location && recordName(location, state)
  useEffect(() => {
    document.title = (name ?? (location ? destinationName(location.section) : 'Page unavailable')) + ' · RUNOPS — Enterprise Agent Operations V1.1.1'
  }, [name, path])
  return <DemoProvider value={{ state, run, incidentHref, reset: () => { reset(); setResetCount(value => value + 1) } }}>
    <ProductShell key={String(paused)} mode="showcase" name={demoUser} location={location ?? { section: 'overview' }} recordName={name}
      screenContext={demoScreenContext(location, state)} demonstrationJourney={<DemonstrationJourney />}
      navigate={target => navigateTo(routePath(target))}
      url={target => '/#' + routePath(target) + fragmentSuffix(fragment)} incidentHref={incidentHref}
      search={query => searchRecords(query, state)} assistant={settings => <DemoAssistant key={resetCount} {...settings} />}
      notifications={attention(state).map(([name, description, section, record]) => ({ name, description, location: { section, record } }))}
      paused={paused} signOut={() => setPaused(true)} {...workspace}>{paused
        ? <><PageHeading title="Operator signed out" description="Your synthetic operator session has ended." />
          <Empty title="Demo workspace"><button className="btn primary" type="button" onClick={() => {
            setPaused(false)
            navigateTo('/overview')
          }}>Resume demo session</button></Empty></>
        : <>{limitReached && <Callout title="Saved demo limit reached" warning>Reset a demo workspace from Settings to save more simulation steps.</Callout>}<Outlet /></>}</ProductShell>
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
const router = createRouter({ routeTree: root.addChildren([home, section, detail]), history: browserHistory, scrollRestoration: true })
const mount = document.getElementById('product-root')
if (!mount) throw new Error('RUNOPS product mount is missing.')
createRoot(mount).render(<RouterProvider router={router} />)
