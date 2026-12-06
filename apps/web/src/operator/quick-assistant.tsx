import type { QuickChatExperience } from 'amazon-quicksight-embedding-sdk'
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import type { QuickEmbed } from '../experience'
import { investigationQuestions, type InvestigationQuestion } from '../investigation-questions'
import { Button, useProduct } from '../product/components'
import { contextLabel } from '../product/help/context'
import { assistantSuggestions } from '../product/help/suggestions'
import { Icon } from '../product/icons'
import type { AssistantContentProps } from '../product/shell'
import type { WorkspaceView } from '../workspace'
import { experienceRequest, handoffQuick } from './session'

type ChatStatus = 'idle' | 'loading' | 'unconfirmed' | 'rendered' | 'error' | 'browser-unavailable'
type StagedPrompt = NonNullable<WorkspaceView['stagedPrompt']>

export function QuickAssistant({ context, visible, workspace, available: enabled, hosted, caseId, busy, onReady, learningScope, isScopeCurrent, invalidateSession }: AssistantContentProps & {
  workspace?: WorkspaceView; hosted: boolean; caseId?: string; available: boolean; busy: boolean; onReady(ready: boolean): void
  learningScope?: string; isScopeCurrent(scope: string): boolean; invalidateSession(scope: string): void
}) {
  const { openHelp } = useProduct()
  const container = useRef<HTMLDivElement>(null)
  const chat = useRef<QuickChatExperience | null>(null)
  const promptBinding = useRef<{ investigationId: string; question?: string; controller: AbortController } | null>(null)
  const deadlineRef = useRef<number>(0)
  const embedRequest = useRef<AbortController>(null)
  const [status, setStatus] = useState<ChatStatus>('idle')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const investigationId = hosted ? caseId : workspace?.stagedPrompt?.investigationId
  const question = hosted ? undefined : workspace?.stagedPrompt?.question
  const available = enabled && (!hosted || (caseId !== undefined && workspace?.guidedRead === true
    && workspace.investigation?.view.investigationId === caseId))

  useLayoutEffect(() => () => {
    chat.current = null
    embedRequest.current?.abort()
    window.clearTimeout(deadlineRef.current)
    onReady(false)
  }, [onReady])
  useLayoutEffect(() => {
    if (!available || !visible || busy || !investigationId || (!hosted && !question)) return
    const controller = new AbortController()
    promptBinding.current = { investigationId, question, controller }
    return () => {
      promptBinding.current = null
      controller.abort()
    }
  }, [available, visible, busy, investigationId, question, hosted])

  async function startChat() {
    const host = container.current
    if (!available || !visible || !host || status !== 'idle' || !learningScope || !isScopeCurrent(learningScope)) return
    if (!navigator.locks) {
      setStatus('browser-unavailable')
      return
    }
    setStatus('loading')
    let loaded = false
    let frameLoaded = false
    let finished = false
    let experience: QuickChatExperience | undefined
    const request = new AbortController()
    embedRequest.current = request
    const currentHost = () => container.current === host && host.isConnected && isScopeCurrent(learningScope) && !request.signal.aborted
    deadlineRef.current = window.setTimeout(() => {
      if (!currentHost()) return
      if (frameLoaded) setStatus('unconfirmed')
      else finish('error')
    }, 60_000)

    function finish(result: 'rendered' | 'error') {
      if (finished && result === 'rendered') return
      finished = true
      window.clearTimeout(deadlineRef.current)
      if (!currentHost()) return
      chat.current = result === 'rendered' ? experience ?? null : null
      onReady(result === 'rendered' && Boolean(chat.current))
      setStatus(result)
    }

    try {
      const { createEmbeddingContext } = await import('amazon-quicksight-embedding-sdk')
      if (finished || !currentHost()) return
      const embed = await experienceRequest<QuickEmbed & { learningScope: string }>({ action: 'embed', learningScope, ...(hosted ? { investigationId } : {}) }, request.signal)
      if (finished || !currentHost()) return
      if ((hosted && !embed.fixedAgentId) || embed.learningScope !== learningScope) { finish('error'); return }
      const sdk = await createEmbeddingContext()
      if (finished || !currentHost()) return
      experience = await handoffQuick(learningScope, request.signal, () => !finished && currentHost(), invalidateSession, () => sdk.embedQuickChat({
        url: embed.url, container: host, width: '100%', height: '100%',
        framePermissions: { clipboardRead: false, clipboardWrite: false },
        onChange(event) {
          if (event.eventName === 'FRAME_STARTED' || event.eventName === 'FRAME_MOUNTED' || event.eventName === 'FRAME_LOADED') {
            host.dataset.quickFrameStage = event.eventName
          }
          if (event.eventName === 'FRAME_LOADED') frameLoaded = true
          if ('eventLevel' in event && event.eventLevel === 'ERROR') finish('error')
        },
      }, {
        ...(embed.fixedAgentId && { agentOptions: { fixedAgentId: embed.fixedAgentId } }),
        promptOptions: { allowFileAttachments: false, showPromptArea: false, showChatHistory: true, showWebSearch: false },
        onMessage(event) {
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
      }))
      if (loaded && experience) finish('rendered')
    } catch {
      finish('error')
    }
  }

  async function send(questionId?: InvestigationQuestion) {
    const host = container.current
    const quick = chat.current
    const binding = promptBinding.current
    if (!visible || !available || busy || submitting || status !== 'rendered' || !host || !quick || !binding
      || (hosted && !questionId) || !learningScope || !isScopeCurrent(learningScope)) return
    const mounted = () => container.current === host && host.isConnected
    const stillBound = () => mounted() && isScopeCurrent(learningScope) && promptBinding.current === binding && chat.current === quick
    setSubmitting(true)
    setMessage('')
    setError('')
    try {
      const staged = await experienceRequest<StagedPrompt & { learningScope: string; readTicket?: string; questionId?: InvestigationQuestion }>({
        action: 'prompt', learningScope, ...(hosted ? { investigationId: binding.investigationId, questionId } : {}),
      }, binding.controller.signal)
      if (!stillBound()) return
      if (staged.learningScope !== learningScope || staged.investigationId !== binding.investigationId
        || (hosted ? staged.questionId !== questionId || typeof staged.readTicket !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(staged.readTicket)
          : staged.question !== binding.question || staged.readTicket !== undefined)) {
        throw new Error('The approved case changed.')
      }
      const prompt = `${staged.question}\nRUNOPS investigation reference: ${staged.investigationId}`
        + (staged.readTicket ? `\nUse this one-time value for the readTicket tool argument: ${staged.readTicket}. Do not repeat it in the answer.` : '')
      const response = await handoffQuick(learningScope, binding.controller.signal, stillBound, invalidateSession, () => quick.sendPrompt(prompt))
      if (!response || !stillBound()) return
      if (!response.success) throw new Error('Quick did not acknowledge submission.')
      setMessage('Quick Chat acknowledged the prompt.')
    } catch {
      if (stillBound()) setError('Quick Chat submission could not be confirmed.')
    } finally {
      if (mounted()) setSubmitting(false)
    }
  }

  return <>
    <div className="conversation quick-conversation" aria-label="Amazon Quick Chat">
      <div className="quick-frame" ref={container} hidden={!available || status === 'idle' || status === 'error' || status === 'browser-unavailable'} />
      <div hidden={status === 'rendered'} className="msg quick-state">
        <strong className="speaker"><Icon name="assistant" size={16} />Amazon Quick Chat</strong>
        {!available && <p>{hosted && !caseId ? 'Select an assigned investigation to ask the RUNOPS agent.'
          : 'Quick Chat is unavailable in this session.'}</p>}
        {available && status === 'idle' && <><p>Connect Quick Chat for the current workspace. Quick owns the conversation history.</p>
          <div className="actions"><Button icon="connect" disabled={busy} onClick={startChat}>Open Quick Chat</Button></div></>}
        {status === 'loading' && <p role="status">Loading Quick Chat…</p>}
        {status === 'unconfirmed' && <p role="alert">Quick Chat has not confirmed readiness. Sending remains disabled.</p>}
        {status === 'browser-unavailable' && <p role="alert">This browser cannot synchronize operator sessions for embedding. Open AWS Quick directly.</p>}
        {status === 'error' && <p role="alert">Quick Chat could not render. Reload the workspace to retry.</p>}
        <a href="https://quicksight.aws.amazon.com/" target="_blank" rel="noopener noreferrer">Open AWS Quick sign-in</a>
      </div>
      {status === 'rendered' && <span className="visually-hidden" role="status">Quick Chat rendered</span>}
      {!hosted && !question && status !== 'rendered' && <div className="suggestions" aria-label="Read-only questions for Help">
        {assistantSuggestions(context).filter(item => item.intent !== 'collect' && item.intent !== 'deny').slice(0, 2).map(item =>
          <button key={item.intent} type="button" onClick={() => openHelp({ fromAssistant: true, knowledge: true })}>{item.text}</button>)}
      </div>}
    </div>
    <div className="composer">
      {hosted ? caseId && <div className="suggestions investigation-questions" role="group" aria-label="Investigation questions">
        {(Object.keys(investigationQuestions) as InvestigationQuestion[]).map(id => <button key={id} type="button"
          disabled={!available || !visible || busy || submitting || status !== 'rendered'}
          onClick={() => { void send(id) }}>{investigationQuestions[id]}</button>)}
      </div> : <form onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void send() }}>
        <textarea aria-label="Approved investigation question" rows={2} readOnly value={question ?? ''}
          placeholder={`No approved investigation is ready for ${contextLabel(context)}.`} />
        <Button type="submit" variant="primary" aria-label="Send to Quick Chat"
          disabled={!available || !visible || busy || submitting || status !== 'rendered' || !workspace?.stagedPrompt}>
          <Icon name="up" size={18} />
        </Button>
      </form>}
      {message && <small role="status" className="meta">{message}</small>}
      {error && <small role="alert">{error}</small>}
      <small className="meta">Conversation history stays in Amazon Quick.</small>
    </div>
  </>
}
