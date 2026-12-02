import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { agents } from './src/fixtures'
import { advanceApproval, collectInvestigation, fixedAgent, newSimulation, proposeOperation, simulateDenial, statusOf } from './src/simulation'

const scope = 'Run team / Production'
function prepared() {
  const gathered = collectInvestigation(newSimulation(scope), fixedAgent)
  const proposal = proposeOperation(gathered.state, fixedAgent, 'Quarantine agent', gathered.id)
  return { ...proposal, id: proposal.id! }
}

describe('RUNOPS browser-owned simulation', () => {
  it('keeps the source artifact frozen and the public manifest synthetic', () => {
    const file = readFileSync(new URL('../../../docs/design/prototypes/RUNOPS-Enterprise-Agent-Operations-V1.0.html', import.meta.url))
    expect(createHash('sha256').update(file).digest('hex')).toBe('e8e286729eeef02770192d5dc1375e2c15c7d7be955ab820a8b14297e02dd701')
    const manifest = JSON.parse(readFileSync(new URL('./evidence.json', import.meta.url), 'utf8'))
    expect(manifest).toHaveLength(6)
    expect(manifest.every((entry: { classification: string; source: string }) =>
      entry.classification === 'simulated' && entry.source === 'synthetic')).toBe(true)
  })

  it('collects scoped session and MCP evidence while independently denying unapproved execution', () => {
    const start = newSimulation(scope)
    const result = collectInvestigation(start, fixedAgent)
    expect(start.investigations.find(row => row.id === result.id)?.phase).toBe(1)
    expect(result.state.investigations.find(row => row.id === result.id)).toMatchObject({
      agent: fixedAgent, phase: 3, status: 'Recommendation ready',
    })
    expect(result.state.evidence.filter(row => row.id.startsWith('EV-S')).map(row => row.source)).toEqual(['Bedrock Managed Agents', 'AgentCore Gateway'])
    expect(proposeOperation(result.state, 'AG-002', 'Quarantine agent', result.id).id).toBeUndefined()
    const denied = simulateDenial(result.state, fixedAgent)
    expect(denied.denials[0]).toMatchObject({ agent: fixedAgent, observed: 'Degraded', challenge: 4 })
    expect(denied.effects).toEqual({})
  })

  it('requires matching authorization, execution and independent verification, with separate reinstatement', () => {
    const { state, id } = prepared()
    const denied = advanceApproval(state, id, 'execute', scope)
    expect(denied.message).toMatch(/^Execution denied/)
    expect(statusOf(denied.state, agents[0])).toBe('Degraded')
    const authorized = advanceApproval(state, id, 'approve', scope).state
    const wrongScope = advanceApproval(authorized, id, 'execute', 'Run team / Development')
    expect(wrongScope.state.effects).toEqual({})
    const executed = advanceApproval(authorized, id, 'execute', scope).state
    expect(statusOf(executed, agents[0])).toBe('Quarantined')
    expect(advanceApproval(executed, id, 'execute', scope).message).toMatch(/^Execution denied/)
    expect(proposeOperation(executed, fixedAgent, 'Reinstate agent').id).toBeUndefined()
    const mismatched = structuredClone(executed)
    mismatched.effects[id].revision += 1
    expect(advanceApproval(mismatched, id, 'verify', scope).message).toMatch(/^Verification incomplete/)
    const verified = advanceApproval(executed, id, 'verify', scope).state
    expect(verified.approvals.find(row => row.id === id)?.status).toBe('Verified')
    const reinstatement = proposeOperation(verified, fixedAgent, 'Reinstate agent')
    expect(reinstatement.id).toBeTruthy()
    expect(reinstatement.id).not.toBe(id)
    expect(reinstatement.state.approvals.find(row => row.id === reinstatement.id)?.status).toBe('Pending')
    const permitted = advanceApproval(reinstatement.state, reinstatement.id!, 'approve', scope).state
    const resumed = advanceApproval(permitted, reinstatement.id!, 'execute', scope).state
    expect(statusOf(resumed, agents[0])).toBe('Healthy')
    const restored = advanceApproval(resumed, reinstatement.id!, 'verify', scope).state
    expect(restored.approvals.find(row => row.id === reinstatement.id)?.status).toBe('Verified')
  })

  it('invalidates changed revisions, expires stale proposals and supports rejection and reset', () => {
    const { state, id } = prepared()
    expect(advanceApproval(state, id, 'reject', scope).state.approvals.find(row => row.id === id)?.status).toBe('Rejected')
    const authorized = advanceApproval(state, id, 'approve', scope).state
    const revised = advanceApproval(authorized, id, 'revise', scope).state
    expect(revised.approvals.find(row => row.id === id)).toMatchObject({ status: 'Invalidated', revision: 2 })
    expect(advanceApproval(revised, id, 'execute', scope).state.effects).toEqual({})
    const submitted = advanceApproval(revised, id, 'resubmit', scope).state
    expect(submitted.approvals.find(row => row.id === id)).toMatchObject({ status: 'Pending', revision: 2 })
    const expired = advanceApproval(submitted, id, 'expire', scope).state
    expect(expired.approvals.find(row => row.id === id)?.status).toBe('Expired')
    expect(advanceApproval(expired, id, 'execute', scope).state.effects).toEqual({})
    expect(newSimulation(scope).approvals).toHaveLength(6)
  })
})
