import { describe, expect, it } from 'vitest'
import { decodeCheckpoint, encodeCheckpoint, maxSavedSteps, restoreSimulations } from './src/checkpoint'
import { newSimulation } from './src/simulation'

const baseline = decodeCheckpoint('')
const production = 'Run team / Production'
const staging = 'Reliability lab / Staging'

function fragment(value: unknown) {
  return 'demo-v1.' + Buffer.from(JSON.stringify(value)).toString('base64url')
}

describe('public demo URL checkpoint', () => {
  it('restores view preferences and replays verified demo progress only in its original scope', () => {
    const checkpoint = { ...baseline, workspace: 'Reliability lab', environment: 'Staging', theme: 'dark', commands: {
      [production]: [['collect', 'AG-001'], ['proposal', 'AG-001', 'Quarantine agent', 'INV-042'],
        ['approval', 'APR-118', 'approve'], ['approval', 'APR-118', 'execute'], ['approval', 'APR-118', 'verify']],
      [staging]: [['deny', 'AG-001', 4]],
    } } satisfies Parameters<typeof encodeCheckpoint>[0]
    const decoded = decodeCheckpoint(encodeCheckpoint(checkpoint))
    expect(decoded).toEqual(checkpoint)
    const restored = restoreSimulations(decoded)
    expect(restored[production].approvals.find(row => row.id === 'APR-118')).toMatchObject({ status: 'Verified', verification: 'EV-V1' })
    expect(restored[production].effects['APR-118']).toMatchObject({ environment: production })
    expect(restored[staging]).toMatchObject({ statuses: {}, effects: {}, denials: [{ agent: 'AG-001', challenge: 4 }] })
  })

  it('replays approval decisions through the simulator and supports clearing a scope', () => {
    const proposal = ['proposal', 'AG-001', 'Quarantine agent', 'INV-042']
    const execute = ['approval', 'APR-118', 'execute']
    const checkpoint = decodeCheckpoint(fragment(['Run team', 'Production', 'light', [[production, [proposal, execute]]]]))
    const replayed = restoreSimulations(checkpoint)[production]
    expect(replayed.effects).toEqual({})
    expect(replayed.approvals.find(row => row.id === 'APR-118')?.status).toBe('Pending')
    expect(newSimulation(production).approvals.some(row => row.id === 'APR-118')).toBe(false)
    expect(encodeCheckpoint({ ...checkpoint, commands: {} })).toBe('')
  })

  it('rejects unknown versions, scopes, fixture IDs, actions, extra input and oversized journals', () => {
    const forged = [
      ['Unknown', 'Production', 'dark', []],
      ['Run team', 'Unknown', 'dark', []],
      ['Run team', 'Production', 'other', []],
      ['Run team', 'Production', 'light', [['Private workspace', [['clock']]]]],
      ['Run team', 'Production', 'light', [[production, [['collect', 'external-agent']]]]],
      ['Run team', 'Production', 'light', [[production, [['collect', 'AG-001', 'arbitrary text']]]]],
      ['Run team', 'Production', 'light', [[production, [['deny', 'AG-001', 999]]]]],
      ['Run team', 'Production', 'light', [[production, [['approval', 'APR-118', 'unknown']]]]],
      ['Run team', 'Production', 'light', [[production, [['proposal', 'AG-001', 'Quarantine agent', 'external-case']]]]],
      ['Run team', 'Production', 'light', [[production, [['clock']]], [production, [['clock']]]]],
      ['Run team', 'Production', 'light', [[production, Array.from({ length: maxSavedSteps + 1 }, () => ['clock'])]]],
    ]
    for (const value of forged) expect(decodeCheckpoint(fragment(value))).toEqual(baseline)
    expect(decodeCheckpoint('demo-v2.payload')).toEqual(baseline)
    expect(decodeCheckpoint('demo-v1.invalid!')).toEqual(baseline)
    expect(decodeCheckpoint('demo-v1.' + 'A'.repeat(12_000))).toEqual(baseline)
  })
})
