import { createFileRoute } from '@tanstack/react-router'
import type { QuickChatExperience } from 'amazon-quicksight-embedding-sdk'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  scenarios,
  type InvestigationReservation,
  type QuickEmbed,
  type Scenario,
  type SessionView,
} from '../experience'

export const Route = createFileRoute('/')({ component: Experience })

async function experienceRequest<T>(input?: Record<string, unknown>): Promise<T> {
  const response = await fetch('/api/experience', input && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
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
              {session.preview && <span className="tag">Local preview</span>}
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

function Workspace({ preview, initialRecords, sessionBusy }: {
  preview: boolean
  initialRecords: InvestigationReservation[]
  sessionBusy: boolean
}) {
  const container = useRef<HTMLDivElement>(null)
  const chat = useRef<QuickChatExperience | null>(null)
  const [chatStatus, setChatStatus] = useState<ChatStatus>('idle')
  const [scenario, setScenario] = useState<Scenario>('availability')
  const [records, setRecords] = useState(initialRecords)
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [sendError, setSendError] = useState('')

  async function startChat() {
    const host = container.current
    if (!host) return

    setChatStatus('loading')
    let loaded = false
    let frameLoaded = false
    let finished = false
    let experience: QuickChatExperience | undefined
    const deadline = window.setTimeout(() => {
      if (frameLoaded) setChatStatus('unconfirmed')
      else finish('error')
    }, 60_000)

    function finish(status: 'rendered' | 'error') {
      if (finished) return
      finished = true
      window.clearTimeout(deadline)
      chat.current = status === 'rendered' ? experience ?? null : null
      setChatStatus(status)
    }

    try {
      const { createEmbeddingContext } = await import('amazon-quicksight-embedding-sdk')
      const embed = await experienceRequest<QuickEmbed>({ action: 'embed' })
      if (finished) return
      const context = await createEmbeddingContext()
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
            if (!finished) finish('error')
            else {
              chat.current = null
              setChatStatus('error')
            }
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
    const quick = chat.current
    if (submitting || sessionBusy || (!preview && !quick)) return
    setSubmitting(true)
    setMessage('')
    setSendError('')
    let reserved = false

    try {
      const record = await experienceRequest<InvestigationReservation>({ action: 'reserve', scenario })
      reserved = true
      setRecords((previous) => [record, ...previous].slice(0, 50))
      if (quick) {
        const prompt = `${scenarios[scenario].question}\nRUNOPS investigation reference: ${record.investigationId}`
        const response = await quick.sendPrompt(prompt)
        if (!response.success) throw new Error('Quick Chat did not acknowledge the prompt.')
        setMessage('Quick Chat acknowledged the prompt. The investigation is awaiting the connector.')
      } else {
        setMessage('Synthetic investigation reserved for this preview session.')
      }
    } catch {
      setSendError(reserved
        ? 'RUNOPS reserved the investigation. Quick Chat submission could not be confirmed.'
        : 'RUNOPS could not reserve the investigation.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="workspace">
      <section className="panel chat" aria-labelledby="chat-title">
        <div className="panel-header">
          <h2 id="chat-title">Quick Chat</h2>
          <p>Conversation history stays in Amazon Quick.</p>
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
          <label htmlFor="scenario">Synthetic prompt</label>
          <select id="scenario" value={scenario} onChange={(event) => setScenario(event.target.value as Scenario)} disabled={submitting}>
            {Object.entries(scenarios).map(([key, value]) => <option key={key} value={key}>{value.title}</option>)}
          </select>
          <p className="prompt-text">{scenarios[scenario].question}</p>
          <button className="primary" type="submit" disabled={sessionBusy || submitting || (!preview && chatStatus !== 'rendered')}>
            {submitting ? 'Submitting…' : preview ? 'Reserve investigation' : 'Send to Quick Chat'}
          </button>
          {message && <p role="status">{message}</p>}
          {sendError && <p className="error" role="alert">{sendError}</p>}
        </form>
      </section>
      <section className="panel" aria-labelledby="native-title">
        <div className="panel-header">
          <h2 id="native-title">RUNOPS records</h2>
          <p>Investigation references for this operator.</p>
        </div>
        {records.length === 0 ? <p className="empty records-empty">No investigations yet.</p> : (
          <ul className="records">
            {records.map((record) => (
              <li key={record.investigationId}>
                <strong>{scenarios[record.scenario].title}</strong>
                <span className="tag">{preview ? 'Synthetic preview' : 'Awaiting connector'}</span>
                <code>{record.investigationId}</code>
                <time dateTime={record.createdAt}>{record.createdAt.slice(0, 16).replace('T', ' ')} UTC</time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
