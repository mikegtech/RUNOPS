import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useState, type FormEvent } from 'react'
import type { SessionView } from '../experience'
import { Badge, Button, Empty, PageHeading, Panel, RecordButton, RecordLink, useProduct } from '../product/components'
import { TopologyArt } from '../product/charts'
import { Icon } from '../product/icons'
import { destinationName, isDestination, routePath, type ProductLocation } from '../product/routes'
import { ProductShell } from '../product/shell'
import { QuickAssistant } from './quick-assistant'
import { experienceRequest } from './session'
import { OperatorPages } from './pages'

function pathLocation(path: string): ProductLocation | undefined {
  if (path === '/') return { section: 'overview' }
  try {
    const [section, record, extra] = path.split('/').filter(Boolean).map(decodeURIComponent)
    if (!extra && isDestination(section)) return { section, record }
  } catch { /* The workspace shows an unknown route. */ }
}

export function OperatorApp() {
  const [session, setSession] = useState<SessionView>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loopback, setLoopback] = useState(false)
  const [quickReady, setQuickReady] = useState(false)
  const path = useRouterState({ select: current => current.location.pathname })
  const navigate = useNavigate()
  const location = pathLocation(path)

  useEffect(() => {
    const controller = new AbortController()
    setLoopback(window.location.hostname === 'localhost')
    experienceRequest<SessionView>(undefined, controller.signal).then(setSession).catch(() => {
      if (!controller.signal.aborted) setError('The operator workspace is unavailable.')
    })
    return () => controller.abort()
  }, [])

  const live = session?.signedIn && !session.preview
  useEffect(() => {
    if (!live || busy) return
    let controller: AbortController | undefined
    const timer = window.setInterval(() => {
      if (controller) return
      const active = new AbortController()
      controller = active
      experienceRequest<SessionView>(undefined, active.signal).then((result) => {
        if (!active.signal.aborted) setSession(result)
      }).catch(() => {
        if (!active.signal.aborted) setSession(prior => prior?.signedIn ? { ...prior, workspace: undefined } : prior)
      }).finally(() => { controller = undefined })
    }, 5000)
    return () => {
      clearInterval(timer)
      controller?.abort()
    }
  }, [live, busy])

  async function signIn(preview: boolean, event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    const accessCode = event && new FormData(event.currentTarget).get('code')
    setBusy(true)
    setError('')
    try {
      setSession(await experienceRequest<SessionView>({ action: 'sign-in', accessCode, preview }))
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Operator sign-in was unavailable.')
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    setBusy(true)
    setError('')
    try {
      setSession(await experienceRequest<SessionView>({ action: 'sign-out' }))
    } catch {
      setError('Could not sign out.')
    } finally {
      setBusy(false)
    }
  }

  const workspace = session?.signedIn ? session.workspace : undefined
  const scope = workspace?.localReadOnlyPreview ? 'Local read-only preview' : 'Private operations'
  const recordName = location?.record && location.section === 'investigations' ? 'Investigation ' + location.record : undefined
  const shell = <ProductShell key={session?.signedIn ? session.preview ? 'preview' : 'operator' : 'signed-out'} mode="operator"
    location={location ?? { section: 'overview' }} recordName={recordName} environment={scope}
    navigate={target => { void navigate({ to: routePath(target) }) }} url={routePath}
    signOut={session?.signedIn ? signOut : undefined}
    assistant={props => <QuickAssistant {...props} workspace={workspace} available={Boolean(live)} busy={busy} onReady={setQuickReady} />}>
    {error && <p role="alert" className="operator-alert">{error}</p>}
    {!session?.signedIn ? <>
      <PageHeading title="Operator sign-in" description="Access the private RUNOPS workspace and its scoped evidence." />
      <Panel title="Operator workspace">
        {!session ? <p role="status">{error ? 'Operator access is unavailable.' : 'Checking operator session…'}</p>
          : loopback ? <form className="operator-access" onSubmit={event => { void signIn(false, event) }}>
            <label htmlFor="access-code">Access code</label><input id="access-code" name="code" type="password" autoComplete="current-password" required />
            <div className="actions"><Button variant="primary" type="submit" disabled={busy}>Sign in</Button>
              {session.preview && <Button disabled={busy} onClick={() => { void signIn(true) }}>Open local preview</Button>}</div>
          </form> : <Empty title="Private authentication required">Contact the workspace owner for authorized access.</Empty>}
      </Panel>
    </> : location ? location.section === 'overview' && !location.record
      ? <OperatorOverview session={session} /> : <OperatorPages location={location} session={session} quickReady={quickReady} /> : <>
      <PageHeading title="Page unavailable" description="This route is unavailable in the RUNOPS workspace." />
      <Empty title="Open a workspace"><RecordLink section="overview" title="Return to overview" subtitle="Operations overview" icon="overview" /></Empty>
    </>}
  </ProductShell>
  return shell
}

export function OperatorOverview({ session }: { session: Extract<SessionView, { signedIn: true }> }) {
  const { ask, go } = useProduct()
  const workspace = session.workspace
  return <>
    <PageHeading title="Operations overview" description="Your scoped agent environment, in one workspace." overview
      tools={<Badge>{workspace?.localReadOnlyPreview ? 'Local read-only preview' : 'Read-only operations'}</Badge>} />
    <section className="hero"><TopologyArt /><div className="hero-k"><Icon name="assistant" size={16} />RUNOPS ASSISTANT</div>
      <h2><button type="button" onClick={() => ask()}>What would you like to investigate?</button></h2>
      <div className="hero-prompts"><button type="button" onClick={() => go({ section: 'agents' })}><Icon name="agents" size={14} /> Fleet evidence</button>
        <button type="button" onClick={() => go({ section: 'investigations' })}><Icon name="investigate" size={14} /> Investigation evidence</button>
        <button type="button" onClick={() => go({ section: 'connections' })}><Icon name="connect" size={14} /> Connections</button></div>
    </section>
    <div className="sectionline"><h2>Operating summary</h2></div>
    <div className="overviewgrid">
      <Panel title="Fleet health">{workspace?.fleet.length ? <RecordLink section="agents" title="Scoped fleet observations"
        subtitle={workspace.fleet.length + ' available receipts'} icon="agents" /> : <p>Scoped fleet observations are unavailable.</p>}</Panel>
      <Panel title="Investigations">{workspace?.investigation ? <RecordLink section="investigations" record={workspace.investigation.view.investigationId}
        title="Operator investigation" subtitle={workspace.investigation.view.investigationId} status={workspace.investigation.view.status.replaceAll('_', ' ')}
        icon="investigate" /> : <p>No scoped investigation is available.</p>}</Panel>
      <Panel title="Assistant"><RecordButton title="Open RUNOPS Assistant" subtitle="Quick owns conversation history" icon="assistant" onClick={() => ask()} /></Panel>
      <Panel title="Managed-service connections"><RecordLink section="connections" title="Manage connections" subtitle="Compare scoped capability records" icon="connect" /></Panel>
    </div>
  </>
}
