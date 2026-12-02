import type { InvestigationView, WorkloadState } from '../../../packages/contracts/src/index'

export interface FleetReceipt {
  source: 'registry' | 'runtime_probe'
  observedAt: string
  state: WorkloadState
  summary: string
}

export interface WorkspaceView {
  fleet: FleetReceipt[]
  investigation?: {
    view: Omit<InvestigationView, 'targetRef'>
    source: 'retained_live_bma' | 'unavailable'
    observedAt: string | null
  }
  stagedPrompt?: { investigationId: string; question: string }
}
