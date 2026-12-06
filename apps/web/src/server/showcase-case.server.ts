import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { investigationQuestions, type InvestigationQuestion } from '../investigation-questions.ts'
import type { WorkspaceInvestigation } from '../workspace'
import { stateKey, validShowcaseTicket, type HostedState } from './hosted-state.server.ts'
import type { ShowcaseRecords } from './showcase-receipt.server.ts'
import { connectorBinding, record, scopedProjection } from './workspace.server.ts'

const maxAssignmentMs = 24 * 60 * 60 * 1000
const ticketMs = 90_000

type Assignment = { investigationId: string; grantId: string; approvedAt: number; expiresAt: number }
export type SessionLease = { key: string; revision: string; expiresAt: number }
type ReadPermit = { issuer: string; subject: string; investigationId: string; assignment: Assignment; session: SessionLease }

export function investigationReference(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value) && !/^\d{12}$/.test(value)
}

export function showcaseReadConfig(env = process.env) {
  if (env.RUNOPS_SHOWCASE_READ_ENABLED !== '1') return
  try {
    const value = record(JSON.parse(env.RUNOPS_SHOWCASE_READ_CONFIG ?? 'null'))
    const connector = connectorBinding(value?.connector, true)
    const { webClientId, fixedAgentId, gatewayId } = value ?? {}
    if (!connector || connector.scope !== 'runops-investigations/invoke' || !investigationReference(webClientId)
      || webClientId === connector.clientId || !investigationReference(fixedAgentId) || !investigationReference(gatewayId)) return
    return { connector, webClientId, fixedAgentId, gatewayId }
  } catch {
    return
  }
}

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

export function assignmentPrincipalKey(issuer: string, subject: string) {
  return digest(JSON.stringify([issuer, subject]))
}

export async function currentAssignments(records: ShowcaseRecords, issuer: string, subject: string): Promise<Assignment[]> {
  const raw = await records.assignments(assignmentPrincipalKey(issuer, subject))
  if (!raw) return []
  try {
    const entries = record(JSON.parse(raw))
    if (!entries) return []
    const now = Date.now()
    return Object.entries(entries).flatMap(([investigationId, entry]) => {
      const item = record(entry)
      if (!item || !investigationReference(investigationId) || !investigationReference(item.grantId)
        || typeof item.approvedAt !== 'string' || typeof item.expiresAt !== 'string') return []
      const approvedAt = Date.parse(item.approvedAt)
      const expiresAt = Date.parse(item.expiresAt)
      if (!(approvedAt <= now && now < expiresAt && expiresAt - approvedAt <= maxAssignmentMs)) return []
      return [{ investigationId, grantId: item.grantId, approvedAt, expiresAt }]
    }).sort((left, right) => left.investigationId.localeCompare(right.investigationId))
  } catch {
    return []
  }
}

export function isCurrentAssignment(assignments: Assignment[], expected: Assignment) {
  return assignments.some(grant => grant.investigationId === expected.investigationId && grant.grantId === expected.grantId
    && grant.approvedAt === expected.approvedAt && grant.expiresAt === expected.expiresAt && grant.expiresAt > Date.now())
}

export async function readShowcaseCase(records: ShowcaseRecords, assignment: Assignment): Promise<WorkspaceInvestigation | undefined> {
  const { investigationId, approvedAt } = assignment
  try {
    const stored = await records.investigation(investigationId)
    if (!stored || Buffer.byteLength(stored.receiptJson) > 128 * 1024) return
    const metadata = record(JSON.parse(stored.recordJson))
    if (!metadata || metadata.investigationId !== investigationId || stored.receiptJson.length === 0
      || !investigationReference(metadata.caseKey) || !investigationReference(metadata.targetRef)
      || !investigationReference(metadata.retainedOwnerSubject)
      || metadata.receiptSha256 !== digest(stored.receiptJson)) return
    const receipt = record(JSON.parse(stored.receiptJson))
    const input = record(receipt?.input)
    const proof = record(receipt?.proof)
    const original = record(proof?.view)
    if (!receipt || receipt.ownerSubject !== metadata.retainedOwnerSubject || receipt.caseKey !== metadata.caseKey
      || input?.investigationId !== investigationId || input.targetRef !== metadata.targetRef || typeof input.question !== 'string' || !input.question.trim()
      || !proof || !original || (original.status !== 'blocked' && original.status !== 'recommendation_ready')
      || proof.independentlyVerified !== true || typeof proof.observedAt !== 'string' || !/^\d{4}-\d\d-\d\dT/.test(proof.observedAt)
      || !(Date.parse(proof.observedAt) <= approvedAt)) return
    const projection = scopedProjection(original, { investigationId, targetRef: metadata.targetRef })
    if (!projection || projection.status !== original.status || !Array.isArray(original.evidence)
      || projection.evidence.length !== original.evidence.length
      || new Set(projection.evidence.map(item => item.evidenceId)).size !== projection.evidence.length) return
    const { targetRef: _target, ...view } = projection
    return { view, source: 'retained_live_bma', observedAt: proof.observedAt }
  } catch {
    return
  }
}

export function guidedQuestion(question: InvestigationQuestion) {
  return investigationQuestions[question] + ' Use the RUNOPS Assigned Investigations connector tool runops-assigned-read___runops_get_investigation exactly once for the supplied investigation reference and ticket.'
    + ' Answer only from that result. Include its investigation reference, readReceipt, original observation time and the relevant evidence IDs and timestamps.'
    + ' For blocked cases, use the returned recommendation and name missing evidence. If the read is denied or unavailable, say so and stop.'
}

export async function issueShowcaseTicket(store: HostedState, issuer: string, subject: string, assignment: Assignment, session: SessionLease) {
  const now = Date.now()
  const expiresAt = Math.min(now + ticketMs, assignment.expiresAt, session.expiresAt)
  if (expiresAt - now < 1000) return
  const ticket = randomBytes(24).toString('base64url')
  const created = await store.put<ReadPermit>(stateKey('showcase-read', ticket), { revision: randomUUID(), expiresAt,
    value: { issuer, subject, investigationId: assignment.investigationId, assignment, session } })
  return created ? ticket : undefined
}

export async function consumeShowcaseRead(store: HostedState, records: ShowcaseRecords, sessionIsCurrent: (lease: SessionLease) => Promise<boolean>,
  issuer: string, subject: string, investigationId: string, ticket: string) {
  if (!validShowcaseTicket.test(ticket)) return
  const key = stateKey('showcase-read', ticket)
  const saved = await store.read<ReadPermit>(key)
  if (!saved || saved.expiresAt <= Date.now()) return
  const permit = saved.value
  if (permit.issuer !== issuer || permit.subject !== subject || permit.investigationId !== investigationId) return

  async function authorized() {
    const [grants, session] = await Promise.all([currentAssignments(records, issuer, subject), sessionIsCurrent(permit.session)])
    return session && permit.session.expiresAt > Date.now() && isCurrentAssignment(grants, permit.assignment)
  }
  if (!await authorized() || !await store.remove(key, saved.revision, Date.now())) return
  const result = await readShowcaseCase(records, permit.assignment)
  if (result && saved.expiresAt > Date.now() && await authorized()) return result
}
