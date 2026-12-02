export const owner = 'b021b87e-78af-43f6-9bb0-e89652639826'
export const events = []
export const settings = { alterLease: undefined, alterActivation: undefined }
const startsAtMs = Date.now() - 1000
const expiresAtMs = startsAtMs + 120_000
const identity = {
  operatorRef: 'synthetic-operator',
  gatewayId: 'private-fixture-gateway',
  targetId: 'private-fixture-target',
  targetName: 'fixture-target',
}

export async function authorize(request) {
  if (request.ownerSubject !== owner || request.caseKey !== 'controlled-error'
    || request.input.investigationId !== 'staged-investigation' || request.input.targetRef !== 'demo-target') return
  const activation = { ownerSubject: owner, caseKey: request.caseKey, investigationId: request.input.investigationId,
    targetRef: request.input.targetRef, startsAtMs, expiresAtMs, ...identity }
  return settings.alterActivation ? settings.alterActivation(activation) : activation
}

export async function bind(scope) {
  events.push({ event: 'bind', scope })
  const staged = await authorize(scope)
  if (!staged) throw new Error('Fixture activation unavailable.')
  return {
    ...staged,
    mode: 'single-investigation-lab',
    privateSessionRef: scope.sessionId,
    expiresAtMs: Math.min(staged.expiresAtMs, scope.acceptedExpiresAtMs),
    ...settings.alterLease,
    async close() { events.push({ event: 'close' }) },
  }
}

export async function verifyEvidence(scope, evidence) {
  events.push({ event: 'verify', scope })
  return (await authorize(scope)) !== undefined && evidence.evidenceId === 'observed-health'
}

export async function recordPrivateReceipt(request, receipt) {
  events.push({ event: 'record', request, receipt })
}
