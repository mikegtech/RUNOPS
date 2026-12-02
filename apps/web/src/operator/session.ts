export async function experienceRequest<T>(input?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/experience', input ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal,
  } : { signal })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'RUNOPS is unavailable.')
  return result
}
