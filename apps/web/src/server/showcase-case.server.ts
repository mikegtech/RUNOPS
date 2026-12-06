import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { WorkspaceInvestigation, WorkspaceView } from '../workspace'
import { quickUserInAccount, type HostedIdentity } from './hosted-auth.server.ts'
import { stateKey, validShowcaseTicket, type HostedState } from './hosted-state.server.ts'
import { hostedCaseReceipt } from './showcase-receipt.server.ts'
import { approvedQuestion, oauthBinding, record, scopedProjection, type QuickBinding } from './workspace.server.ts'

const readQuestion = 'Use the RUNOPS Investigations connector once for the assigned retained investigation. Return its status, source, original observation time, evidence references with their observation times, and the read receipt. If the read fails, report that and stop.'
const ref = /^[A-Za-z0-9_-]{1,80}$/
const maxAssignmentMs = 24 * 60 * 60 * 1000
const ticketMs = 90_000

export type ShowcaseAssignment = {
  grantId: string; operator: HostedIdentity; webClientId: string; connector: QuickBinding; fixedAgentId: string; gatewayId: string
  caseKey: string; investigationId: string; targetRef: string; retainedOwnerSubject: string; receiptSha256: string
  approvedAt: number; expiresAt: number
}

type ReadPermit = { grantId: string; scope: string }
type ReceiptSource = () => Promise<string | undefined>

function isRef(value: unknown): value is string {
  return typeof value === 'string' && ref.test(value) && !/^\d{12}$/.test(value)
}

function active(assignment: Pick<ShowcaseAssignment, 'approvedAt' | 'expiresAt'>, now: number) {
  return Number.isSafeInteger(assignment.approvedAt) && Number.isSafeInteger(assignment.expiresAt)
    && assignment.approvedAt <= now && now < assignment.expiresAt && assignment.expiresAt - assignment.approvedAt <= maxAssignmentMs
}

export function showcaseAssignment(env = process.env, now = Date.now()): ShowcaseAssignment | undefined {
  if (env.RUNOPS_SHOWCASE_READ_ENABLED !== '1') return
  try {
    const item = record(JSON.parse(env.RUNOPS_SHOWCASE_READ_ASSIGNMENT ?? 'null'))
    const principal = record(item?.operator)
    const connector = oauthBinding(item?.connector, true)
    if (!item || !connector || !principal) return
    const { grantId, webClientId, fixedAgentId, gatewayId, caseKey, investigationId, targetRef, retainedOwnerSubject, receiptSha256 } = item
    if (!isRef(grantId) || !isRef(webClientId) || webClientId === connector.clientId || !isRef(fixedAgentId) || !isRef(gatewayId)
      || !isRef(caseKey) || !isRef(investigationId) || !isRef(targetRef) || !isRef(retainedOwnerSubject)
      || typeof receiptSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(receiptSha256)
      || !isRef(principal.owner) || !quickUserInAccount(principal.quickUserArn, env)
      || principal.issuer !== connector.issuer || principal.subject !== connector.subject
      || connector.scope !== 'runops-investigations/invoke') return
    if (typeof item.approvedAt !== 'string' || typeof item.expiresAt !== 'string') return
    const approvedAt = Date.parse(item.approvedAt)
    const expiresAt = Date.parse(item.expiresAt)
    if (!active({ approvedAt, expiresAt }, now)) return
    return { grantId, operator: { issuer: connector.issuer, subject: connector.subject, owner: principal.owner, quickUserArn: principal.quickUserArn },
      webClientId, connector, fixedAgentId, gatewayId, caseKey, investigationId, targetRef, retainedOwnerSubject, receiptSha256, approvedAt, expiresAt }
  } catch {
    return
  }
}

function permitScope(a: ShowcaseAssignment) {
  const scope = JSON.stringify([a.operator.issuer, a.operator.subject, a.operator.owner, a.operator.quickUserArn, a.webClientId, a.connector.clientId,
    a.connector.audience, a.connector.scope, a.connector.redirectUri, a.investigationId, a.caseKey, a.targetRef, a.retainedOwnerSubject,
    a.fixedAgentId, a.gatewayId, a.receiptSha256, a.approvedAt, a.expiresAt])
  return createHash('sha256').update(scope).digest('hex')
}

export function ownsShowcaseCase(a: ShowcaseAssignment, principal: HostedIdentity, webClientId: string) {
  return a.webClientId === webClientId && a.operator.issuer === principal.issuer && a.operator.subject === principal.subject
    && a.operator.owner === principal.owner && a.operator.quickUserArn === principal.quickUserArn
}

export async function readShowcaseCase(a: ShowcaseAssignment, read: ReceiptSource = hostedCaseReceipt): Promise<WorkspaceInvestigation | undefined> {
  if (!active(a, Date.now())) return
  try {
    const raw = await read()
    if (!raw || Buffer.byteLength(raw) > 128 * 1024 || createHash('sha256').update(raw, 'utf8').digest('hex') !== a.receiptSha256) return
    const receipt = record(JSON.parse(raw))
    const input = record(receipt?.input)
    const proof = record(receipt?.proof)
    const reported = record(proof?.view)
    if (!active(a, Date.now()) || !receipt || receipt.ownerSubject !== a.retainedOwnerSubject || receipt.caseKey !== a.caseKey
      || input?.investigationId !== a.investigationId || input.targetRef !== a.targetRef || input.question !== approvedQuestion
      || !proof || !reported || (reported.status !== 'blocked' && reported.status !== 'recommendation_ready')
      || proof.independentlyVerified !== true || typeof proof.observedAt !== 'string' || !/^\d{4}-\d\d-\d\dT/.test(proof.observedAt)
      || !Number.isFinite(Date.parse(proof.observedAt)) || Date.parse(proof.observedAt) > a.approvedAt) return
    const projection = scopedProjection(reported, { investigationId: a.investigationId, targetRef: a.targetRef, question: approvedQuestion })
    if (!projection || projection.status !== reported.status || !Array.isArray(reported.evidence)
      || projection.evidence.length !== reported.evidence.length
      || new Set(projection.evidence.map(item => item.evidenceId)).size !== projection.evidence.length
      || (reported.recommendation !== undefined && !projection.recommendation)) return
    if (!projection.evidence.length && (projection.status !== 'blocked' || projection.recommendation?.disposition !== 'ask_for_evidence'
      || projection.recommendation.explanationOrigin !== 'runops_normalized')) return
    const { targetRef: _target, ...view } = projection
    return { view, source: 'retained_live_bma', observedAt: proof.observedAt }
  } catch {
    return
  }
}

export async function showcaseWorkspace(a: ShowcaseAssignment, principal: HostedIdentity, webClientId: string,
  quickEnabled: boolean, fixedAgentId: string | undefined, read?: ReceiptSource): Promise<WorkspaceView | undefined> {
  if (!ownsShowcaseCase(a, principal, webClientId)) return
  const investigation = await readShowcaseCase(a, read)
  if (!investigation) return
  return { fleet: [], investigation,
    stagedPrompt: quickEnabled && fixedAgentId === a.fixedAgentId ? { investigationId: a.investigationId, question: readQuestion, requiresTicket: true } : undefined }
}

export async function issueShowcaseTicket(store: HostedState, a: ShowcaseAssignment) {
  const now = Date.now()
  if (!active(a, now)) return
  const ticket = randomBytes(24).toString('base64url')
  const created = await store.put<ReadPermit>(stateKey('showcase-read', ticket), { revision: randomUUID(),
    expiresAt: Math.min(now + ticketMs, a.expiresAt), value: { grantId: a.grantId, scope: permitScope(a) } })
  return created ? ticket : undefined
}

export async function useShowcaseTicket(store: HostedState, a: ShowcaseAssignment, ticket: string) {
  if (!validShowcaseTicket.test(ticket) || !active(a, Date.now())) return false
  const key = stateKey('showcase-read', ticket)
  const permit = await store.read<ReadPermit>(key)
  if (!permit || permit.expiresAt <= Date.now() || !active(a, Date.now())
    || permit.value.grantId !== a.grantId || permit.value.scope !== permitScope(a)) return false
  return store.remove(key, permit.revision)
}
