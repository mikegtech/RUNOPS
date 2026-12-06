export const operatorBase = import.meta.env.BASE_URL
export const operatorPath = (path = '') => operatorBase + path.replace(/^\//, '')

export async function experienceRequest<T>(input?: Record<string, unknown>, signal?: AbortSignal, investigationId?: string): Promise<T> {
  const body = input ? JSON.stringify(input) : undefined
  const headers = new Headers()
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json')
    if (operatorBase === '/workspace/') {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
      headers.set('x-amz-content-sha256', Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join(''))
    }
  }
  const query = body === undefined && investigationId ? '?' + new URLSearchParams({ investigationId }) : ''
  const response = await fetch(operatorPath('api/experience') + query, { method: body === undefined ? 'GET' : 'POST', headers, body, signal })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'RUNOPS is unavailable.')
  return result
}

export async function beginHostedSignIn(returnPath: string) {
  if (!navigator.locks) throw new Error('This browser cannot synchronize operator sign-in.')
  const { authorizationUrl } = await experienceRequest<{ authorizationUrl: string }>(
    { action: 'begin-hosted-sign-in', returnPath }, AbortSignal.timeout(10_000))
  window.location.assign(authorizationUrl)
}

// Sibling tabs receive only an invalidation signal. The server still decides the active session.
export const operatorSessionSignal = 'runops.operator-session-invalidation'

export function notifyOperatorSessionChange() {
  try { localStorage.setItem(operatorSessionSignal, crypto.randomUUID()) }
  catch { /* An authenticated refresh still detects a session change. */ }
}

export function watchOperatorSessionChanges(recheck: () => void) {
  const invalidate = (event: StorageEvent) => {
    if (event.key === operatorSessionSignal) recheck()
  }
  const restore = (event: PageTransitionEvent) => { if (event.persisted) recheck() }
  window.addEventListener('storage', invalidate)
  window.addEventListener('pageshow', restore)
  return () => {
    window.removeEventListener('storage', invalidate)
    window.removeEventListener('pageshow', restore)
  }
}

const operatorSessionLock = 'runops.operator-session'

export function updateOperatorSession<T>(input: Record<string, unknown>) {
  const update = async () => {
    const result = await experienceRequest<T>(input, AbortSignal.timeout(10_000))
    notifyOperatorSessionChange()
    return result
  }
  return navigator.locks ? navigator.locks.request(operatorSessionLock, update) : update()
}

export async function handoffQuick<T>(scope: string, signal: AbortSignal, isCurrent: () => boolean,
  invalidate: (scope: string) => void, invoke: () => Promise<T>) {
  if (!navigator.locks) throw new Error('This browser cannot synchronize Quick Chat sessions.')
  const handoff = await navigator.locks.request(operatorSessionLock, { signal }, async () => {
    if (!isCurrent()) return
    let current: { matches: boolean }
    try {
      const recheck = AbortSignal.any([signal, AbortSignal.timeout(3_000)])
      current = await experienceRequest({ action: 'check-scope', learningScope: scope }, recheck)
    } catch {
      if (isCurrent()) invalidate(scope)
      return
    }
    if (!isCurrent()) return
    if (current?.matches !== true) {
      invalidate(scope)
      return
    }
    // Release the lock once the SDK has been called, even if it never acknowledges.
    return { response: invoke() }
  })
  return handoff?.response
}
