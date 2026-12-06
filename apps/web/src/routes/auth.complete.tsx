import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import type { SessionView } from '../experience'
import { OperatorAccessLayout } from '../operator/access-layout'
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
  return <OperatorAccessLayout icon="security" label="Returning to RUNOPS" title="Checking your workspace access…"
    description="Your organization has returned you to RUNOPS. We’re checking your session, assignment, and requested destination."
    progress="Checking identity and assignment" />
}
