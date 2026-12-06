import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { beginHostedSignIn, operatorPath } from '../operator/session'

export const Route = createFileRoute('/signed-out')({
  headers: () => ({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }),
  validateSearch: (search: Record<string, unknown>) => ({
    reason: search.reason === 'unassigned' || search.reason === 'sign-in' ? search.reason : undefined,
  }),
  component: SignedOut,
})

function SignedOut() {
  const { reason } = Route.useSearch()
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState('')
  async function retry() {
    setRetrying(true)
    setRetryError('')
    try { await beginHostedSignIn(window.location.hash.slice(1) || operatorPath()) }
    catch { setRetryError('Sign-in is unavailable. Try again or contact your RUNOPS workspace owner.'); setRetrying(false) }
  }
  if (reason === 'unassigned') return <main className="operator-alert"><h1>Workspace access required</h1>
    <p>Your workforce sign-in succeeded. Ask your RUNOPS workspace owner to assign your workforce account to this workspace.</p>
    <p><a href={operatorPath()}>Return to RUNOPS</a></p>
  </main>
  if (reason === 'sign-in') return <main className="operator-alert"><h1>Sign-in did not complete</h1>
    <p>You can try signing in again with your organization.</p>
    <button type="button" disabled={retrying} onClick={() => { void retry() }}>Try signing in again</button>
    {retryError && <p role="alert">{retryError}</p>}
  </main>
  return <main className="operator-alert"><h1>Operator access</h1>
    <p>You can return to the workspace to sign in.</p>
    <p><a href={operatorPath()}>Return to RUNOPS</a></p>
  </main>
}
