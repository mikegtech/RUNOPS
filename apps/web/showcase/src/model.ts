import type { EvidenceSource } from '../../src/product/help/context'
import type { ExecutionProvider } from '../../src/product/help/catalog'

export type AgentStatus = 'Healthy' | 'Degraded' | 'Offline' | 'Quarantined'
export interface Agent {
  id: string
  name: string
  role: string
  p: number
  provider: string
  model: string
  app: string
  status: AgentStatus
  assignment: string
  time: string
  source: string
  runtime: string
  owner: string
}

export interface EvidenceItem {
  channel?: EvidenceSource
  id: string
  name: string
  source: string
  time: string
  body: string
  ref: string
}

export interface WorkItem {
  id: string
  title: string
  status: string
  agent: string
  inv: string | null
  ev: string
  request?: string
}

export interface KnowledgeDocument {
  id: string
  name: string
  type: string
  owner: string
  rev: string
  status: string
  body: string
  agents: string[]
}

export interface Investigation {
  executionProvider?: ExecutionProvider
  id: string
  name: string
  agent: string
  severity: string
  status: string
  investigator: string
  provider: string
  ev: string[]
  next: string
  phase: number
  kind?: 'reinstatement'
}

export type Operation = 'Quarantine agent' | 'Reinstate agent' | 'Capture queue diagnostics'
  | 'Retry recovery probe' | 'Refresh scope snapshot' | 'Expand context budget'
  | 'Refresh dependency map' | 'Refresh runbook index'
export type ApprovalStatus = 'Pending' | 'Authorized' | 'Rejected' | 'Expired' | 'Invalidated' | 'Executed' | 'Verified'
export interface Approval {
  id: string
  agent: string
  operation: Operation
  investigation: string | null
  status: ApprovalStatus
  reason: string
  revision: number
  scope: string
  expires: number
  binding?: string
  history: string[]
  verification?: string
}

export interface Effect {
  agent: string
  operation: Operation
  revision: number
  scope: string
  environment: string
}

export interface Denial {
  time: string
  agent: string
  challenge: number
  observed: AgentStatus
}

export interface Simulation {
  clock: number
  investigations: Investigation[]
  approvals: Approval[]
  work: WorkItem[]
  evidence: EvidenceItem[]
  statuses: Record<string, AgentStatus>
  effects: Record<string, Effect>
  denials: Denial[]
}
