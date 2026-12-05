import { createFileRoute } from '@tanstack/react-router'
import { operatorPath } from '../operator/session'

export const Route = createFileRoute('/signed-out')({
  headers: () => ({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }),
  validateSearch: (search: Record<string, unknown>) => ({ reason: search.reason === 'sign-in' ? 'sign-in' : undefined }),
  component: SignedOut,
})

function SignedOut() {
  const { reason } = Route.useSearch()
  return <main className="operator-alert"><h1>Operator access</h1>
    <p>{reason ? 'Sign-in did not complete or this identity has no workspace assignment.' : 'You can return to the workspace to sign in.'}</p>
    <p><a href={operatorPath()}>Return to RUNOPS</a></p>
  </main>
}
