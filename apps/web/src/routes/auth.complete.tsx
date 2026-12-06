import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import type { SessionView } from '../experience'
import { operatorPath, updateOperatorSession } from '../operator/session'

export const Route = createFileRoute('/auth/complete')({
  headers: () => ({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }),
  component: CompleteSignIn,
})

function CompleteSignIn() {
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    const failed = () => window.location.replace(operatorPath('signed-out?reason=sign-in'))
    if (!navigator.locks) { failed(); return }
    updateOperatorSession<SessionView & { returnPath?: string }>({ action: 'finish-hosted-sign-in' }).then(result => {
      if (result.signedIn) window.location.replace(result.returnPath ?? operatorPath())
      else failed()
    }).catch(failed)
  }, [])
  return <main className="operator-alert"><h1>Completing operator sign-in</h1><p role="status">Checking your workspace access.</p></main>
}
