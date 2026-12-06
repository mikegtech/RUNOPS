import { agents, evidence, invSeed, workSeed } from './fixtures'
import type { Agent, Approval, Operation, Simulation } from './model'

export const fixedAgent = 'AG-001'
export const clockText = (minute: number) =>
  [Math.floor(minute / 60) % 24, minute % 60].map(value => String(value).padStart(2, '0')).join(':')

export const agentById = (id: string) => agents.find(agent => agent.id === id)
export const statusOf = (state: Simulation, agent: Agent) => state.statuses[agent.id] ?? agent.status
export const activeInvestigations = (state: Simulation) => state.investigations.filter(caseView => !['Closed', 'Verified'].includes(caseView.status))
export const pendingApprovals = (state: Simulation) => state.approvals.filter(row => row.status === 'Pending')

function approval(id: string, agent: string, operation: Operation, investigation: string | null, reason: string, expires: number): Approval {
  return { id, agent, operation, investigation, reason, expires, scope: 'Single agent', revision: 1, status: 'Pending', history: [] }
}

export function approvalBinding(record: Approval, environment: string) {
  return JSON.stringify([environment, record.id, record.agent, record.operation, record.scope, record.revision, record.expires])
}

export function newSimulation(environment = 'Run team / Production'): Simulation {
  const approvals = [
    approval('APR-117', 'AG-010', 'Capture queue diagnostics', 'INV-040', 'Recover the missing callback evidence for the queue investigation.', 702),
    approval('APR-116', 'AG-003', 'Retry recovery probe', 'INV-039', 'Repeat one pinned recovery probe to validate the release.', 702),
    approval('APR-115', 'AG-014', 'Refresh scope snapshot', null, 'Capture a fresh policy mapping for the current release.', 702),
    approval('APR-114', 'AG-005', 'Expand context budget', 'INV-041', 'Proposed budget increase exceeds the approved usage envelope.', 702),
    approval('APR-113', 'AG-017', 'Refresh dependency map', null, 'The prior discovery window has closed.', 630),
    approval('APR-112', 'AG-013', 'Refresh runbook index', null, 'Index published revisions for approved incident runbooks.', 630),
  ]
  approvals[2].status = 'Authorized'
  approvals[2].binding = approvalBinding(approvals[2], environment)
  approvals[3].status = 'Rejected'
  approvals[4].status = 'Expired'
  approvals[5].status = 'Verified'
  return { clock: 642, investigations: structuredClone(invSeed), approvals, work: structuredClone(workSeed),
    evidence: structuredClone(evidence), statuses: {}, effects: {}, denials: [] }
}

function recordEvent(state: Simulation, row: Approval, message: string) {
  row.history.push(`${clockText(state.clock)} · ${message}`)
}

function tick(state: Simulation, minutes = 1) {
  state.clock += minutes
  for (const row of state.approvals) {
    if (['Pending', 'Authorized', 'Invalidated'].includes(row.status) && state.clock >= row.expires) {
      row.status = 'Expired'
      delete row.binding
      recordEvent(state, row, 'Decision window expired.')
    }
  }
}

export function advanceClock(previous: Simulation, minutes: number) {
  const next = structuredClone(previous)
  tick(next, minutes)
  return next
}

function addEvidence(state: Simulation, sourceId: string, body: string, caseId: string, target: string) {
  const item = state.evidence.find(row => row.id === sourceId)
  if (!item) throw new Error('Scenario evidence is unavailable.')
  const id = `EV-S${state.evidence.length - evidence.length + 1}`
  state.evidence.push({ ...item, id, body, time: clockText(state.clock), ref: `${caseId} / ${target} / ${sourceId}` })
  return id
}

export function collectInvestigation(previous: Simulation, target: string) {
  const state = structuredClone(previous)
  let view = state.investigations.find(row => row.agent === target && row.kind !== 'reinstatement' && !['Closed', 'Verified'].includes(row.status))
  if (view && view.phase >= 3) return { state: previous, id: view.id }
  const agent = agentById(target)
  if (!agent) return { state: previous }
  tick(state)
  if (!view) {
    view = {
      id: `INV-${String(43 + state.investigations.length - invSeed.length).padStart(3, '0')}`,
      name: `${agent.name} investigation`, agent: target, severity: target === fixedAgent ? 'High' : 'Medium',
      status: 'Investigating', investigator: 'RUNOPS Supervisor', provider: 'Bedrock Managed Agents', executionProvider: 'bedrock-managed-agents', ev: [], next: '', phase: 1,
    }
    state.investigations.unshift(view)
  }
  view.ev = [
    addEvidence(state, 'EV-101', 'The simulator records a fresh scoped managed session for this fictional case.', view.id, target),
    addEvidence(state, 'EV-103', 'The fixture records the bound read-only MCP call and its resulting evidence.', view.id, target),
    ...new Set([...view.ev, 'EV-105']),
  ]
  view.phase = 3
  view.status = 'Recommendation ready'
  view.next = target === fixedAgent
    ? 'Prepare a target-bound quarantine proposal for independent human review. The simulation keeps execution and verification separate.'
    : 'Review the scoped evidence and gather any missing runtime observations.'
  return { state, id: view.id }
}

export function proposeOperation(previous: Simulation, target: string, operation: Operation, caseId?: string) {
  const state = structuredClone(previous)
  if (!agentById(target)) return { state: previous }
  if (caseId && !state.investigations.some(row => row.id === caseId && row.agent === target)) return { state: previous }
  const existing = state.approvals.find(row => row.agent === target && row.operation === operation
    && ['Pending', 'Authorized', 'Invalidated', 'Executed'].includes(row.status))
  if (existing) return { state: previous, id: existing.id }
  const collected = operation !== 'Reinstate agent' && !caseId ? collectInvestigation(state, target) : { state, id: caseId }
  const next = collected.state
  tick(next)
  let investigation = collected.id ?? null
  if (operation === 'Reinstate agent') {
    if (next.statuses[target] !== 'Quarantined' || !next.approvals.some(row =>
      row.agent === target && row.operation === 'Quarantine agent' && row.status === 'Verified')) return { state: previous }
    investigation = `INV-${String(43 + next.investigations.length - invSeed.length).padStart(3, '0')}`
    next.investigations.unshift({
      id: investigation, name: 'Reinstatement readiness', agent: target, severity: 'Medium', status: 'Awaiting authorization',
      investigator: 'Recovery Verifier', provider: 'AgentCore Runtime', executionProvider: 'agentcore-runtime', ev: ['EV-105'], next: 'Confirm readiness before restoring dispatch.',
      phase: 4, kind: 'reinstatement',
    })
  }
  const id = `APR-${118 + next.approvals.length - 6}`
  const reason = operation === 'Reinstate agent' ? 'Restore assignments after verified containment and a separate operator decision.'
    : 'Review the simulated runtime probe failures and the pinned recovery runbook before changing one agent’s operational state.'
  const view = next.investigations.find(row => row.id === investigation)
  if (view) {
    view.status = 'Awaiting authorization'
    view.phase = 4
  }
  const request = approval(id, target, operation, investigation, reason, next.clock + 45)
  recordEvent(next, request, 'Scoped proposal prepared for independent human review.')
  next.approvals.unshift(request)
  for (const item of next.work) {
    if (item.inv === investigation && item.agent === target) {
      item.request = id
      item.status = 'Awaiting authorization'
    }
  }
  return { state: next, id }
}

export const approvalActions = ['approve', 'reject', 'revise', 'resubmit', 'execute', 'verify', 'expire'] as const
export type ApprovalAction = typeof approvalActions[number]

export function advanceApproval(previous: Simulation, id: string, action: ApprovalAction, environment: string) {
  const state = structuredClone(previous)
  const row = state.approvals.find(record => record.id === id)
  if (!row) return { state: previous, message: 'Proposal unavailable.' }
  tick(state, action === 'expire' ? Math.max(1, row.expires - state.clock) : 1)
  const view = state.investigations.find(caseView => caseView.id === row.investigation)
  const work = state.work.filter(item => item.request === id || (row.investigation && item.inv === row.investigation && item.agent === row.agent))
  const stageWork = (status: string) => { for (const item of work) item.status = status }
  const finish = (message: string) => ({ state, message })
  if (row.status === 'Expired') return finish('The simulated decision window has expired.')
  if ((action === 'approve' || action === 'reject') && row.status === 'Pending') {
    row.status = action === 'approve' ? 'Authorized' : 'Rejected'
    if (action === 'approve') row.binding = approvalBinding(row, environment)
    stageWork(action === 'approve' ? 'In progress' : 'Awaiting review')
    recordEvent(state, row, `Revision ${row.revision} ${row.status.toLowerCase()} by the simulated operator.`)
    return finish(row.status)
  }
  if (action === 'revise' && row.status === 'Authorized') {
    row.revision += 1
    row.scope = 'Single agent · current release only'
    row.status = 'Invalidated'
    delete row.binding
    stageWork('Awaiting authorization')
    recordEvent(state, row, 'Proposal scope changed. Prior authorization invalidated.')
    return finish('Authorization invalidated.')
  }
  if (action === 'resubmit' && row.status === 'Invalidated') {
    row.status = 'Pending'
    row.expires = state.clock + 45
    recordEvent(state, row, 'Revised proposal submitted.')
    return finish('Revised proposal submitted.')
  }
  if (action === 'execute') {
    const authorized = row.status === 'Authorized' && row.binding === approvalBinding(row, environment)
      && state.clock < row.expires && !state.effects[id]
    if (!authorized) return finish('Execution denied. A current target-bound operator decision is required.')
    if (row.operation === 'Quarantine agent') state.statuses[row.agent] = 'Quarantined'
    if (row.operation === 'Reinstate agent') state.statuses[row.agent] = 'Healthy'
    state.effects[id] = { agent: row.agent, operation: row.operation, revision: row.revision, scope: row.scope, environment }
    row.status = 'Executed'
    delete row.binding
    if (view) { view.status = 'Verification pending'; view.phase = 5 }
    stageWork('Awaiting review')
    recordEvent(state, row, 'The approved operation was simulated. Verification remains outstanding.')
    return finish('Simulated operation applied.')
  }
  if (action === 'verify' && row.status === 'Executed') {
    const receipt = state.effects[id]
    const actual = state.statuses[row.agent]
    const expected = row.operation === 'Quarantine agent' ? 'Quarantined' : row.operation === 'Reinstate agent' ? 'Healthy' : actual
    if (receipt?.agent !== row.agent || receipt.operation !== row.operation || receipt.revision !== row.revision
      || receipt.environment !== environment || receipt.scope !== row.scope || actual !== expected) {
      return finish('Verification incomplete. The receipt and observed state must agree.')
    }
    row.status = 'Verified'
    const evidenceId = `EV-V${state.approvals.filter(item => item.verification).length + 1}`
    row.verification = evidenceId
    state.evidence.push({ id: evidenceId, channel: 'verification', name: 'Independent verification receipt', source: 'Simulated operational read-back',
      time: clockText(state.clock), ref: `${row.id} / revision ${row.revision}`,
      body: `A separate browser fixture observed ${actual ?? 'the expected state'} for the bound target and revision.` })
    if (view) { view.status = 'Verified'; view.phase = 6; view.ev.push(evidenceId) }
    stageWork('Completed')
    recordEvent(state, row, 'Independent simulation verified the operational effect.')
    return finish('Simulated verification complete.')
  }
  return finish('This revision is not eligible for the selected operation.')
}

export function simulateDenial(previous: Simulation, target: string, challenge = 4) {
  const agent = agentById(target)
  if (!agent) return previous
  const state = structuredClone(previous)
  tick(state)
  state.denials.unshift({ time: clockText(state.clock), agent: target, observed: statusOf(state, agent), challenge })
  return state
}

export type SimulationCommand = ['clock'] | ['collect', string] | ['deny', string, number]
  | ['proposal', string, 'Quarantine agent' | 'Reinstate agent', string?] | ['approval', string, ApprovalAction]

export function runSimulationCommand(state: Simulation, scope: string, command: SimulationCommand): {
  state: Simulation; id?: string; message?: string
} {
  switch (command[0]) {
    case 'clock': return { state: advanceClock(state, 60) }
    case 'collect': return collectInvestigation(state, command[1])
    case 'deny': return { state: simulateDenial(state, command[1], command[2]) }
    case 'proposal': return proposeOperation(state, command[1], command[2], command[3])
    case 'approval': return advanceApproval(state, command[1], command[2], scope)
  }
}
