import { createFileRoute } from '@tanstack/react-router'
import type { QuickChatExperience } from 'amazon-quicksight-embedding-sdk'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import {
  scenarios,
  type InvestigationReservation,
  type QuickEmbed,
  type Scenario,
  type SessionView,
} from '../experience'

import type { WorkspaceInvestigation, WorkspaceView } from '../workspace'

export const Route = createFileRoute('/')({ component: Experience })

async function experienceRequest<T>(input?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/experience', input && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'RUNOPS is unavailable.')
  return result
}

function Experience() {
  const [session, setSession] = useState<SessionView>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    experienceRequest<SessionView>().then(setSession).catch(() => setError('RUNOPS is unavailable.'))
  }, [])

  const live = session?.signedIn && !session.preview
  useEffect(() => {
    if (!live || busy) return
    let active = true
    const timer = window.setInterval(() => {
      experienceRequest<SessionView>().then((view) => {
        if (active) setSession(view)
      }).catch(() => {
        if (active) setSession((prior) => prior?.signedIn ? { ...prior, workspace: undefined } : prior)
      })
    }, 5000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [live, busy])

  async function signIn(preview: boolean, accessCode?: FormDataEntryValue | null) {
    setBusy(true)
    setError('')
    try {
      setSession(await experienceRequest<SessionView>({ action: 'sign-in', accessCode, preview }))
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not sign in.')
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    setBusy(true)
    setError('')
    try {
      await experienceRequest({ action: 'sign-out' })
      window.location.reload()
    } catch {
      setError('Could not sign out.')
      setBusy(false)
    }
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <strong className="wordmark">RUNOPS</strong>
          {session?.signedIn && (
            <div className="session-controls">
              <button className="quiet" onClick={signOut} disabled={busy}>Sign out</button>
            </div>
          )}
        </div>
      </header>
      <main>
        <div className="page-title">
          <h1>Investigations</h1>
          <p>Inspect the dedicated demo runtime and track investigations in RUNOPS.</p>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {session?.signedIn ? (
          <Workspace
            preview={session.preview}
            initialRecords={session.investigations}
            sessionBusy={busy}
            workspace={session.workspace}
          />
        ) : session ? (
          <section className="panel sign-in" aria-labelledby="sign-in-title">
            <h2 id="sign-in-title">Operator sign-in</h2>
            <form onSubmit={(event) => {
              event.preventDefault()
              void signIn(false, new FormData(event.currentTarget).get('code'))
            }}>
              <label htmlFor="access-code">Access code</label>
              <input id="access-code" name="code" type="password" autoComplete="current-password" required />
              <button className="primary" disabled={busy} type="submit">Sign in</button>
              {session.preview && (
                <button className="quiet" disabled={busy} type="button" onClick={() => void signIn(true)}>
                  Open local preview
                </button>
              )}
            </form>
          </section>
        ) : !error && <p role="status">Checking operator session…</p>}
      </main>
    </>
  )
}

type ChatStatus = 'idle' | 'loading' | 'unconfirmed' | 'rendered' | 'error'
type StagedPrompt = NonNullable<WorkspaceView['stagedPrompt']>

function Workspace({ preview, initialRecords, sessionBusy, workspace }: {
  preview: boolean
  initialRecords: InvestigationReservation[]
  sessionBusy: boolean
  workspace?: WorkspaceView
}) {
  const container = useRef<HTMLDivElement>(null)
  const chat = useRef<QuickChatExperience | null>(null)
  const promptBinding = useRef<{ staged: StagedPrompt; controller: AbortController } | null>(null)
  const [chatStatus, setChatStatus] = useState<ChatStatus>('idle')
  const [scenario, setScenario] = useState<Scenario>('availability')
  const [records, setRecords] = useState(initialRecords)
  const [screen, setScreen] = useState<'Chat' | 'Fleet' | 'Investigation'>('Chat')
  const currentInvestigation = workspace?.investigation
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [sendError, setSendError] = useState('')
  const investigationId = workspace?.stagedPrompt?.investigationId
  const question = workspace?.stagedPrompt?.question

  useLayoutEffect(() => {
    if (preview || sessionBusy || !investigationId || !question) return
    const controller = new AbortController()
    promptBinding.current = { staged: { investigationId, question }, controller }
    return () => {
      promptBinding.current = null
      controller.abort()
    }
  }, [preview, sessionBusy, investigationId, question])

  async function startChat() {
    const host = container.current
    if (!host) return

    setChatStatus('loading')
    let loaded = false
    let frameLoaded = false
    let finished = false
    let experience: QuickChatExperience | undefined
    const currentHost = () => container.current === host && host.isConnected
    const deadline = window.setTimeout(() => {
      if (!currentHost()) return
      if (frameLoaded) setChatStatus('unconfirmed')
      else finish('error')
    }, 60_000)

    function finish(status: 'rendered' | 'error') {
      if (finished && status === 'rendered') return
      finished = true
      window.clearTimeout(deadline)
      if (!currentHost()) return
      chat.current = status === 'rendered' ? experience ?? null : null
      setChatStatus(status)
    }

    try {
      const { createEmbeddingContext } = await import('amazon-quicksight-embedding-sdk')
      if (finished || !currentHost()) return
      const embed = await experienceRequest<QuickEmbed>({ action: 'embed' })
      if (finished || !currentHost()) return
      const context = await createEmbeddingContext()
      if (finished || !currentHost()) return
      experience = await context.embedQuickChat({
        url: embed.url,
        container: host,
        width: '100%',
        height: '100%',
        framePermissions: { clipboardRead: false, clipboardWrite: false },
        onChange: (event) => {
          if (event.eventName === 'FRAME_STARTED' || event.eventName === 'FRAME_MOUNTED' || event.eventName === 'FRAME_LOADED') {
            host.dataset.quickFrameStage = event.eventName
          }
          if (event.eventName === 'FRAME_LOADED') frameLoaded = true
          if ('eventLevel' in event && event.eventLevel === 'ERROR') finish('error')
        },
      }, {
        ...(embed.fixedAgentId && { agentOptions: { fixedAgentId: embed.fixedAgentId } }),
        promptOptions: {
          allowFileAttachments: false,
          showPromptArea: false,
          showChatHistory: true,
          showWebSearch: false,
        },
        onMessage: (event) => {
          if (event.eventName === 'CONTENT_LOADED') {
            host.dataset.quickContentStage = event.eventName
            loaded = true
            if (experience) finish('rendered')
          }
          if (event.eventName === 'ERROR_OCCURRED') {
            host.dataset.quickContentStage = event.eventName
            finish('error')
          }
        },
      })
      if (loaded) finish('rendered')
    } catch {
      finish('error')
    }
  }

  async function submitPrompt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const host = container.current
    const quick = chat.current
    const binding = promptBinding.current
    if (!host || submitting || sessionBusy || (!preview && (!quick || !binding))) return
    const currentWorkspace = () => container.current === host && host.isConnected
    const currentPrompt = () => currentWorkspace() && promptBinding.current === binding && chat.current === quick
    setSubmitting(true)
    setMessage('')
    setSendError('')

    try {
      if (preview) {
        const record = await experienceRequest<InvestigationReservation>({ action: 'reserve', scenario })
        setRecords((previous) => [record, ...previous].slice(0, 50))
        setMessage('Synthetic investigation reserved for this preview session.')
      } else if (quick && binding) {
        const staged = await experienceRequest<StagedPrompt>({ action: 'prompt' }, binding.controller.signal)
        if (!currentPrompt()) return
        if (staged.investigationId !== binding.staged.investigationId || staged.question !== binding.staged.question) {
          throw new Error('The staged investigation changed.')
        }
        const prompt = `${staged.question}\nRUNOPS investigation reference: ${staged.investigationId}`
        const response = await quick.sendPrompt(prompt)
        if (!currentPrompt()) return
        if (!response.success) throw new Error('Quick Chat did not acknowledge the prompt.')
        setMessage('Quick Chat acknowledged the prompt.')
      }
    } catch {
      if (preview ? currentWorkspace() : currentPrompt()) {
        setSendError(preview ? 'RUNOPS could not reserve the investigation.' : 'Quick Chat submission could not be confirmed.')
      }
    } finally {
      if (currentWorkspace()) setSubmitting(false)
    }
  }

  return (
    <>
      <nav className="workspace-nav" aria-label="RUNOPS workspace">
        {(['Chat', 'Fleet', 'Investigation'] as const).map((view) => (
          <button key={view} className="quiet" type="button" aria-pressed={screen === view} onClick={() => setScreen(view)}>{view}</button>
        ))}
        <span className="tag">{preview ? 'Synthetic preview' : workspace?.localReadOnlyPreview ? 'Local read-only preview' : 'Read-only operations'}</span>
      </nav>
      <div className={screen === 'Chat' ? 'workspace' : undefined} hidden={screen === 'Fleet'}>
        <section className="panel chat" aria-labelledby="chat-title" hidden={screen !== 'Chat'}>
          <div className="panel-header">
            <h2 id="chat-title">Quick Chat</h2>
            <p>Conversation history stays in Amazon Quick.</p>
            <div className="panel-links">
              <a href="https://quicksight.aws.amazon.com/" target="_blank" rel="noopener noreferrer">Open AWS Quick sign-in</a>
              {(currentInvestigation?.source === 'retained_live_bma' || workspace?.retainedInvestigation) && (
                <a href="#retained-managed-agent-evidence">View retained managed-agent evidence</a>
              )}
            </div>
          </div>
          <div className="chat-body">
            <div className="embed" ref={container} hidden={preview || chatStatus === 'idle' || chatStatus === 'error'} />
            {preview && <p className="empty">Quick Chat is disabled in this local preview.</p>}
            {!preview && chatStatus === 'idle' && (
              <div className="empty"><button className="quiet" type="button" onClick={startChat} disabled={sessionBusy}>Open Quick Chat</button></div>
            )}
            {chatStatus === 'loading' && <p className="loading" role="status">Loading Quick Chat…</p>}
            {chatStatus === 'rendered' && <span className="sr-only" role="status">Quick Chat rendered</span>}
            {(chatStatus === 'unconfirmed' || chatStatus === 'error') && (
              <div className="empty">
                <p role="alert">{chatStatus === 'unconfirmed' ? 'Quick Chat has not confirmed readiness.' : 'Quick Chat could not render.'}</p>
                <button className="quiet" type="button" onClick={() => window.location.reload()}>Reload page</button>
              </div>
            )}
          </div>
          <form className="composer" onSubmit={submitPrompt}>
            {preview ? <>
              <label htmlFor="scenario">Synthetic prompt</label>
              <select id="scenario" value={scenario} onChange={(event) => setScenario(event.target.value as Scenario)} disabled={submitting}>
                {Object.entries(scenarios).map(([key, value]) => <option key={key} value={key}>{value.title}</option>)}
              </select>
              <p className="prompt-text">{scenarios[scenario].question}</p>
            </> : <p className="prompt-text">{workspace?.stagedPrompt?.question ?? 'No authorized case is ready for Quick Chat.'}</p>}
            <button className="primary" type="submit" disabled={sessionBusy || submitting
              || (!preview && (chatStatus !== 'rendered' || !workspace?.stagedPrompt))}>
              {submitting ? 'Submitting…' : preview ? 'Reserve investigation' : 'Send to Quick Chat'}
            </button>
            {message && <p role="status">{message}</p>}
            {sendError && <p className="error" role="alert">{sendError}</p>}
          </form>
        </section>
        <section className="panel" aria-labelledby="native-title">
          <div className="panel-header">
            <h2 id="native-title">Investigation</h2>
            <p>Evidence for the dedicated workload. This workspace has no control authority.</p>
          </div>
          {preview ? records.length === 0 ? <p className="empty records-empty">No investigations yet.</p> : (
            <ul className="records">
              {records.map((record) => (
                <li key={record.investigationId}>
                  <strong>{scenarios[record.scenario].title}</strong>
                  <span className="tag">Synthetic preview</span>
                  <code>{record.investigationId}</code>
                  <time dateTime={record.createdAt}>{formatTime(record.createdAt)}</time>
                </li>
              ))}
            </ul>
          ) : currentInvestigation ? <InvestigationDetail investigation={currentInvestigation} />
            : <p className="empty records-empty">No scoped investigation receipt is available.</p>}
          {!preview && workspace?.retainedInvestigation && (
            <InvestigationDetail investigation={workspace.retainedInvestigation} historical />
          )}
        </section>
      </div>
      {screen === 'Fleet' && (
        <section className="panel" aria-labelledby="fleet-title">
          <div className="panel-header">
            <h2 id="fleet-title">Fleet</h2>
            <p>Read-only observations for the dedicated workload and verification activity.</p>
            <div className="panel-links">
              <a href="https://console.aws.amazon.com/agent-registry/home?region=us-east-1" target="_blank" rel="noopener noreferrer">Open AWS Agent Registry</a>
              <a href="https://console.aws.amazon.com/cloudwatch/home#settings:/omni" target="_blank" rel="noopener noreferrer">Open CloudWatch Omni settings</a>
            </div>
          </div>
          {workspace?.fleet.length ? <ul className="records">
            {workspace.fleet.map((receipt, index) => (
              <li key={index}>
                <strong>{sourceLabels[receipt.source]}</strong>
                {receipt.source === 'coding_agent_insights' ? <>
                  <span className="tag">Historical query receipt</span>
                  <p>{receipt.role} · Assigned to {receipt.assignment}</p>
                  <p>{receipt.verifiedSeries} positive token series independently verified.</p>
                </> : <>
                  <span className="tag">{receipt.state}</span>
                  <p>{receipt.summary}</p>
                </>}
                <time dateTime={receipt.observedAt}>{formatTime(receipt.observedAt)}</time>
              </li>
            ))}
          </ul> : <p className="empty records-empty">No scoped fleet observations are available.</p>}
        </section>
      )}
    </>
  )
}

function InvestigationDetail({ investigation, historical }: { investigation: WorkspaceInvestigation; historical?: true }) {
  const { source, view, execution, observedAt } = investigation
  const retained = source === 'retained_live_bma'
  return (
    <div className="investigation-detail" id={retained ? 'retained-managed-agent-evidence' : undefined} tabIndex={retained ? -1 : undefined}>
      {historical && <h3>Retained evidence</h3>}
      <span className="tag">{view.status.replaceAll('_', ' ')}</span>
      <code>{view.investigationId}</code>
      {observedAt && (<p>{retained ? 'Retained live BMA receipt' : 'Managed BMA investigation'} · {formatTime(observedAt)}</p>)}
      {execution === 'accepted' && <p>The managed investigation is queued.</p>}
      {execution === 'collecting' && <p>The managed agent is collecting evidence.</p>}
      {execution === 'uncertain' && <p>The managed investigation outcome is uncertain. RUNOPS will keep this case blocked from retry.</p>}
      {execution === 'expired' && <p>The investigation expired before the managed run started.</p>}
      {source === 'unavailable' && !execution && <p>Verified investigation evidence is unavailable.</p>}
      {view.recommendation?.explanationOrigin === 'runops_normalized' && <span className="tag">RUNOPS recommendation summary</span>}
      {view.recommendation && <p>{view.recommendation.explanation}</p>}
      <ul className="records">
        {view.evidence.map((evidence) => (
          <li key={evidence.evidenceId}>
            <strong>{sourceLabels[evidence.source]}</strong>
            <p>{evidence.summary}</p>
            <time dateTime={evidence.observedAt}>{formatTime(evidence.observedAt)}</time>
            <code>{evidence.evidenceId}</code>
          </li>
        ))}
      </ul>
    </div>
  )
}

const sourceLabels = {
  registry: 'Agent Registry',
  cloudwatch: 'CloudWatch',
  knowledge: 'Runbook',
  runtime_probe: 'Runtime health probe',
  coding_agent_insights: 'CloudWatch Coding Agent Insights query',
}

function formatTime(value: string) {
  return new Date(value).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
}
