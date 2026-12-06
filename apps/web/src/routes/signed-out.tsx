import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import type { SessionView } from '../experience'
import { OperatorAccessLayout } from '../operator/access-layout'
import { beginHostedSignIn, experienceRequest, notifyOperatorSessionChange, operatorPath, updateOperatorSession, watchOperatorSessionChanges } from '../operator/session'
import { Button } from '../product/components'

export const Route = createFileRoute('/signed-out')({
  headers: () => ({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }),
  validateSearch: (search: Record<string, unknown>) => ({
    reason: search.reason === 'unassigned' || search.reason === 'sign-in' ? search.reason : undefined,
  }),
  component: SignedOut,
})

function SignedOut() {
  const { reason } = Route.useSearch()
  if (reason === 'unassigned') return <MissingAssignment />
  if (reason === 'sign-in') return <SignInAgain failed />
  return <ConfirmSignOut />
}

function SignInAgain({ failed = false }: { failed?: boolean }) {
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState('')
  async function retry() {
    setRetrying(true)
    setRetryError('')
    try { await beginHostedSignIn(window.location.hash.slice(1) || operatorPath()) }
    catch { setRetryError('Sign-in is unavailable. Try again or contact your RUNOPS workspace owner.'); setRetrying(false) }
  }
  return <OperatorAccessLayout icon={failed ? 'alert' : 'checkcircle'} label={failed ? 'Sign-in not completed' : 'RUNOPS session status'}
    title={failed ? 'We couldn’t complete sign-in.' : 'Signed out of RUNOPS'}
    description={failed ? 'RUNOPS couldn’t confirm your sign-in. Start a new sign-in with your organization.'
      : 'Case details and the embedded conversation are hidden on this page.'}
    footnote={failed ? undefined : 'Your organization and Amazon Quick may still have their own sessions. This confirmation applies to RUNOPS only.'}>
    <Button variant="primary" icon={failed ? 'refresh' : 'lock'} disabled={retrying} onClick={() => { void retry() }}>
      {failed ? 'Try signing in again' : 'Sign in again'}
    </Button>
    {retrying && <p role="status">Opening your organization’s sign-in…</p>}
    {retryError && <p role="alert">{retryError}</p>}
  </OperatorAccessLayout>
}

function MissingAssignment() {
  const request = 'Please assign my organization account to the RUNOPS operator workspace.'
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle')

  async function copyRequest() {
    try { await navigator.clipboard.writeText(request); setCopyState('copied') }
    catch { setCopyState('manual') }
  }

  return <OperatorAccessLayout icon="user" label="Workspace assignment required" title="A workspace is next."
    description="Ask your RUNOPS workspace owner to assign your organization account to this workspace."
    footnote="Your workspace owner can grant an assignment. Repeating sign-in cannot grant access.">
    <Button variant="primary" icon="document" onClick={() => { void copyRequest() }}>Copy access request</Button>
    {copyState === 'copied' && <p role="status">Access request copied. Send it to your workspace owner.</p>}
    {copyState === 'manual' && <>
      <label htmlFor="operator-access-request">Copy this request and send it to your workspace owner.</label>
      <textarea id="operator-access-request" readOnly value={request} />
    </>}
    <a className="operator-auth-link" href={operatorPath()}>Return to operator workspace</a>
  </OperatorAccessLayout>
}

function ConfirmSignOut() {
  const [status, setStatus] = useState<'checking' | 'confirmed' | 'unconfirmed'>('checking')
  const [ending, setEnding] = useState(false)
  const pendingCheck = useRef<AbortController>(null)

  useEffect(() => {
    function recheck() {
      pendingCheck.current?.abort()
      const request = new AbortController()
      pendingCheck.current = request
      setStatus('checking')
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)])
      experienceRequest<SessionView>(undefined, signal).then(session => {
        if (!request.signal.aborted) setStatus(session.signedIn === false ? 'confirmed' : 'unconfirmed')
      }).catch(() => {
        if (!request.signal.aborted) setStatus('unconfirmed')
      })
    }
    const stopWatching = watchOperatorSessionChanges(recheck)
    recheck()
    return () => {
      stopWatching()
      pendingCheck.current?.abort()
    }
  }, [])

  async function finish() {
    pendingCheck.current?.abort()
    setEnding(true)
    try {
      const result = await updateOperatorSession<SessionView & { logoutUrl?: string }>({ action: 'sign-out' })
      if (result.logoutUrl) { window.location.replace(result.logoutUrl); return }
      if (result.signedIn === false) setStatus('confirmed')
    } catch {
      pendingCheck.current?.abort()
      setStatus('unconfirmed')
      // A lost response can follow a successful revocation.
      notifyOperatorSessionChange()
    }
    setEnding(false)
  }

  if (status === 'confirmed') return <SignInAgain />
  if (status === 'checking' || ending) return <OperatorAccessLayout icon="lock" label="Leaving the private workspace"
    title="Checking your RUNOPS session…" description="Case details and the conversation stay hidden while RUNOPS checks your sign-out."
    progress={ending ? 'Ending the RUNOPS session' : 'Checking sign-out status'} />
  return <OperatorAccessLayout icon="alert" label="Sign-out not confirmed" title="We couldn’t confirm sign-out."
    description="Case details and the conversation stay hidden. Finish signing out to end your RUNOPS session.">
    <Button variant="primary" icon="refresh" onClick={() => { void finish() }}>Finish signing out</Button>
  </OperatorAccessLayout>
}
