export const calls = []

export function loadBmaConfig() {
  return { targetRef: 'demo-target' }
}

export function createBmaInvestigationRunner(config, { bind, verifyEvidence, recordPrivateReceipt }) {
  return async request => {
    const { input } = request
    if (input.targetRef !== config.targetRef) throw new Error('Fixture target mismatch.')
    calls.push({ event: 'open', request })
    const sessionId = 'private-fixture-session'
    const scope = { ...request, sessionId }
    await recordPrivateReceipt(request, { investigationId: input.investigationId, targetRef: input.targetRef, sessionId })
    const lease = await bind(scope)
    try {
      if (lease.ownerSubject !== request.ownerSubject || lease.caseKey !== request.caseKey
        || lease.sessionId !== sessionId || lease.startsAtMs > Date.now() || lease.expiresAtMs <= Date.now()) {
        throw new Error('Fixture lease mismatch.')
      }
      calls.push({ event: 'turn', request })
      const item = {
        evidenceId: 'observed-health',
        source: 'cloudwatch',
        observedAt: new Date().toISOString(),
        summary: 'A scoped health check was observed.',
      }
      const evidence = await verifyEvidence(scope, item) ? [item] : []
      return {
        investigationId: input.investigationId,
        targetRef: input.targetRef,
        status: 'blocked',
        evidence,
        recommendation: {
          investigationId: input.investigationId,
          disposition: 'ask_for_evidence',
          explanation: 'Evidence unavailable from registry, knowledge.',
          explanationOrigin: 'runops_normalized',
          evidenceIds: evidence.map(row => row.evidenceId),
        },
      }
    } finally {
      await lease.close()
    }
  }
}
