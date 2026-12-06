import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { SessionView } from '../experience'
import type { WorkspaceView } from '../workspace'
import type { HelpContext } from '../product/help/context'
import { Badge, Button, Empty, PageHeading, Panel, RecordButton, RecordLink, useProduct } from '../product/components'
import { TopologyArt } from '../product/charts'
import { Icon } from '../product/icons'
import { destinationName, isDestination, routePath, type ProductLocation } from '../product/routes'
import { ProductShell } from '../product/shell'
import { quickContentObservation, type Qualification } from '../product/help/qualification'
import { QuickAssistant } from './quick-assistant'
import { beginHostedSignIn, experienceRequest, notifyOperatorSessionChange, operatorBase, operatorPath, operatorSessionSignal, updateOperatorSession } from './session'
import { OperatorPages } from './pages'

function pathLocation(path: string): ProductLocation | undefined {
  if (path === '/') return { section: 'overview' }
  try {
    const [section, record, extra] = path.split('/').filter(Boolean).map(decodeURIComponent)
    if (!extra && isDestination(section)) return { section, record }
  } catch { /* The workspace shows an unknown route. */ }
}

function operatorScreenContext(location: ProductLocation | undefined, workspace?: WorkspaceView): Pick<HelpContext, 'record' | 'agent' | 'application'> {
  if (!workspace || !location) return {}
  const { section, record: id } = location
  if (section === 'agents' && id === 'scoped-workload') return {
    record: { kind: 'agent' }, agent: { id, provider: 'agentcore-runtime', discovery: workspace.fleet.some(row => row.source === 'registry') ? 'registry' : undefined },
  }
  if (section === 'applications' && id === 'RUNOPS') return { application: id, record: { kind: 'application', integrations: [] } }
  const investigation = workspace.investigation
  if (section === 'investigations' && investigation && (!id || investigation.view.investigationId === id)) return {
    record: { kind: 'investigation', executor: investigation.source === 'unavailable' ? undefined : 'bedrock-managed-agents',
      evidence: investigation.view.evidence.map(item => item.source) },
  }
  if (section === 'knowledge' && id) {
    const item = [workspace.investigation, workspace.retainedInvestigation].flatMap(view => view?.view.evidence ?? [])
      .find(item => item.source === 'knowledge' && item.evidenceId === id)
    if (item) return { record: { kind: 'knowledge', revision: item.sourceRevision, retrieval: 'scoped-mcp', integrations: ['gateway'] } }
  }
  return {}
}

export function OperatorApp() {
  const [session, setSession] = useState<SessionView>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retryLogout, setRetryLogout] = useState(false)
  const [loopback, setLoopback] = useState(false)
  const [quickReady, setQuickReady] = useState<string>()
  const [authEpoch, setAuthEpoch] = useState(0)
  const revision = useRef(0)
  const activeScope = useRef<string>(undefined)
  const isScopeCurrent = useCallback((scope: string) => activeScope.current === scope, [])
  const adoptSession = useCallback((next: SessionView) => {
    const scope = next.signedIn ? next.learningScope : undefined
    if (activeScope.current !== scope) setQuickReady(undefined)
    activeScope.current = scope
    setSession(next)
  }, [])
  const onReady = useCallback((ready: boolean) => setQuickReady(ready ? new Date().toISOString() : undefined), [])
  const path = useRouterState({ select: current => current.location.pathname })
  const navigate = useNavigate()
  const localPath = path === operatorBase.slice(0, -1) ? '/' : path.startsWith(operatorBase) ? path.slice(operatorBase.length - 1) : path
  const location = pathLocation(localPath)

  const invalidateSession = useCallback((scope?: string) => {
    if (scope && activeScope.current !== scope) return
    revision.current++
    activeScope.current = undefined
    setQuickReady(undefined)
    setSession(undefined)
    setAuthEpoch(previous => previous + 1)
  }, [])

  useEffect(() => {
    const invalidate = (event: StorageEvent) => {
      if (event.key === operatorSessionSignal) invalidateSession()
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) invalidateSession() }
    window.addEventListener('storage', invalidate)
    window.addEventListener('pageshow', restore)
    return () => {
      window.removeEventListener('storage', invalidate)
      window.removeEventListener('pageshow', restore)
    }
  }, [invalidateSession])

  useEffect(() => {
    const controller = new AbortController()
    const captured = revision.current
    setLoopback(window.location.hostname === 'localhost')
    experienceRequest<SessionView>(undefined, controller.signal).then(result => {
      if (!controller.signal.aborted && captured === revision.current) adoptSession(result)
    }).catch(() => {
      if (!controller.signal.aborted && captured === revision.current) setError('The operator workspace is unavailable.')
    })
    return () => controller.abort()
  }, [authEpoch, adoptSession])

  const live = session?.signedIn && !session.preview && session.quickAvailable !== false
  useEffect(() => {
    if (!session?.signedIn || busy) return
    let controller: AbortController | undefined
    const timer = window.setInterval(() => {
      if (controller) return
      const active = new AbortController()
      const captured = revision.current
      controller = active
      experienceRequest<SessionView>(undefined, active.signal).then((result) => {
        if (!active.signal.aborted && captured === revision.current) adoptSession(result)
      }).catch(() => {
        if (!active.signal.aborted && captured === revision.current) setSession(prior => prior?.signedIn ? { ...prior, workspace: undefined } : prior)
      }).finally(() => { controller = undefined })
    }, 5000)
    return () => {
      clearInterval(timer)
      controller?.abort()
    }
  }, [session?.signedIn, busy, authEpoch, adoptSession])

  async function signIn(preview: boolean, event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    const accessCode = event && new FormData(event.currentTarget).get('code')
    const captured = ++revision.current
    setBusy(true)
    setError('')
    try {
      const result = await updateOperatorSession<SessionView>({ action: 'sign-in', accessCode, preview })
      if (captured === revision.current) adoptSession(result)
      else setAuthEpoch(previous => previous + 1)
    } catch (failure) {
      if (captured === revision.current) setError(failure instanceof Error ? failure.message : 'Operator sign-in was unavailable.')
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    const captured = ++revision.current
    activeScope.current = undefined
    setBusy(true)
    setError('')
    if (operatorBase === '/workspace/') setSession(undefined)
    try {
      const result = await updateOperatorSession<SessionView & { logoutUrl?: string }>({ action: 'sign-out' })
      if (result.logoutUrl) { window.location.replace(result.logoutUrl); return }
      if (captured === revision.current) adoptSession(result)
      else setAuthEpoch(previous => previous + 1)
    } catch {
      if (captured === revision.current) {
        if (operatorBase === '/workspace/') {
          invalidateSession()
          notifyOperatorSessionChange()
          setRetryLogout(true)
        }
        else if (session) adoptSession(session)
        setError('Could not sign out.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function hostedSignIn() {
    setBusy(true)
    setError('')
    try {
      await beginHostedSignIn(window.location.pathname)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Operator sign-in was unavailable.')
      setBusy(false)
    }
  }

  const workspace = session?.signedIn ? session.workspace : undefined
  const scope = workspace?.localReadOnlyPreview ? 'Local read-only preview' : 'Private operations'
  const recordName = location?.record && location.section === 'investigations'
    && workspace?.investigation?.view.investigationId === location.record ? 'Investigation ' + location.record : undefined
  const learningScope = session?.signedIn ? session.learningScope : undefined
  const qualifications: Qualification[] = quickReady && learningScope ? [quickContentObservation(quickReady)] : []
  const scoped = workspace?.investigation
  if (scoped?.source === 'managed_bma' && scoped.execution === 'completed' && scoped.observedAt && scoped.view.evidence.length) {
    qualifications.push({ id: 'operator-scope-bma', integration: 'bma', capability: 'Current scoped managed investigation',
      state: 'Available and independently verified', scope: 'Authorized operator investigation', observedOn: scoped.observedAt,
      source: { label: 'Managed investigation evidence verifier' }, summary: 'The current scoped result includes independently verified evidence.', mode: 'operator' })
  }
  const shell = <ProductShell key={learningScope ?? 'signed-out'} mode="operator" qualifications={qualifications}
    location={location ?? { section: 'overview' }} recordName={recordName} environment={scope}
    name={session?.signedIn ? session.displayName : undefined}
    screenContext={operatorScreenContext(location, workspace)}
    projectionKey={JSON.stringify(workspace ? [workspace.investigation, workspace.retainedInvestigation] : null)}
    navigate={target => { void navigate({ to: routePath(target) }) }} url={target => operatorPath(routePath(target))}
    signOut={session?.signedIn ? signOut : undefined}
    assistant={props => <QuickAssistant {...props} workspace={workspace} available={Boolean(live)} busy={busy} onReady={onReady}
      learningScope={learningScope} isScopeCurrent={isScopeCurrent} invalidateSession={invalidateSession} />}>
    {error && <p role="alert" className="operator-alert">{error}</p>}
    {retryLogout && <Button disabled={busy} onClick={() => { void signOut() }}>Finish signing out</Button>}
    {!session?.signedIn ? <>
      <PageHeading title="Operator sign-in" description="Access the private RUNOPS workspace and its scoped evidence." />
      <Panel title="Operator workspace">
        {!session ? <p role="status">{error ? 'Operator access is unavailable.' : 'Checking operator session…'}</p>
          : session.hostedSignIn ? <Button variant="primary" disabled={busy || retryLogout} onClick={() => { void hostedSignIn() }}>Sign in with your organization</Button>
            : loopback ? <form className="operator-access" onSubmit={event => { void signIn(false, event) }}>
            <label htmlFor="access-code">Access code</label><input id="access-code" name="code" type="password" autoComplete="current-password" required />
            <div className="actions"><Button variant="primary" type="submit" disabled={busy}>Sign in</Button>
              {session.preview && <Button disabled={busy} onClick={() => { void signIn(true) }}>Open local preview</Button>}</div>
          </form> : <Empty title="Private authentication required">Contact the workspace owner for authorized access.</Empty>}
      </Panel>
    </> : location ? location.section === 'overview' && !location.record
      ? <OperatorOverview session={session} /> : <OperatorPages location={location} session={session} /> : <>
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
