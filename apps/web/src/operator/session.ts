export async function experienceRequest<T>(input?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/experience', input ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal,
  } : { signal })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'RUNOPS is unavailable.')
  return result
}
// Sibling tabs receive only an invalidation signal. The server still decides the active session.
export const operatorSessionSignal = 'runops.operator-session-invalidation'

export function notifyOperatorSessionChange() {
  try { localStorage.setItem(operatorSessionSignal, crypto.randomUUID()) }
  catch { /* An authenticated refresh still detects a session change. */ }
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
