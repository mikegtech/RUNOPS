import type { InvestigationView, WorkloadState } from '../../../packages/contracts/src/index'

export interface WorkloadReceipt {
  source: 'registry' | 'runtime_probe'
  observedAt: string
  state: WorkloadState
  summary: string
}

export interface CodingAgentReceipt {
  source: 'coding_agent_insights'
  observedAt: string
  role: 'Infrastructure verification'
  assignment: 'RUNOPS'
  verifiedSeries: number
}

export type FleetReceipt = WorkloadReceipt | CodingAgentReceipt

export interface WorkspaceView {
  fleet: FleetReceipt[]
  localReadOnlyPreview?: true
  investigation?: {
    view: Omit<InvestigationView, 'targetRef'>
    source: 'retained_live_bma' | 'managed_bma' | 'unavailable'
    observedAt: string | null
    execution?: 'accepted' | 'collecting' | 'completed' | 'uncertain' | 'expired'
  }
  stagedPrompt?: { investigationId: string; question: string }
}
