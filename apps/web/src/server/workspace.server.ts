import { lstat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { EvidenceRef, InvestigationView, StartInvestigation } from '../../../../packages/contracts/src/index'
import type { FleetReceipt, WorkloadReceipt, WorkspaceView } from '../workspace'
import { createManagedInvestigationBroker, type ManagedProgress } from './managed-investigation.server.ts'
import { loadManagedRuntime, type ManagedModules } from './managed-runtime.server.ts'
import { privateJson } from './private-json.server.ts'

export const approvedQuestion = 'What does the current evidence indicate for the RUNOPS demonstration workload?'
const retainedReadQuestion = 'Use the RUNOPS Investigations connector to read the investigation referenced below exactly once. Return the status, source, original observation time, evidence references and their observation times, and readReceipt. If the read fails, report the error and stop.'
const refPattern = /^[a-zA-Z0-9_-]{1,80}$/
const caseStatuses = ['accepted', 'collecting', 'recommendation_ready', 'blocked', 'closed']
const evidenceSources = ['registry', 'cloudwatch', 'knowledge']
const states = ['invocable', 'quarantining', 'quarantined', 'reinstating', 'unknown']

type Json = Record<string, unknown>
export interface QuickBinding {
  issuer: string
  clientId: string
  audience: string
  scope: string
  subject: string
  redirectUri: string
}
interface WorkspaceConfig {
  ownerQuickUserArn: string
  ownerSubject?: string
  localReadOnlyPreview?: { ownerRef: string; origin: string }
  caseKey: string
  boundCase: StartInvestigation
  startUntil: number
  oauth?: QuickBinding
  ledgerDirectory: string
  caseReaderModule?: string
  caseReceiptFile?: string
  transportVerified: boolean
  quickReadOnly: boolean
  fleetFile?: string
  managed?: ManagedModules
}

export function record(value: unknown): Json | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : undefined
}

function cleanText(value: unknown, limit = 400): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= limit
    && !/arn:|https?:|\b\d{12}\b|[\u0000-\u001f\u007f]/i.test(value)
}

function reference(value: unknown): value is string {
  return typeof value === 'string' && refPattern.test(value) && !/^\d{12}$/.test(value)
}

function observedAt(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value))
}

function privatePath(value: unknown): value is string {
  return typeof value === 'string' && isAbsolute(value)
}

function exactHttps(value: unknown): value is string {
  if (typeof value !== 'string' || /[\s\n\r]/.test(value)) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
  } catch {
    return false
  }
}

const subjectPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export function connectorBinding(value: unknown, quickReadOnly: boolean): Omit<QuickBinding, 'subject'> | undefined {
  const item = record(value)
  if (!item) return
  const { issuer, clientId, audience, scope, redirectUri } = item
  if (!exactHttps(issuer) || !/^https:\/\/(?:issuer-)?cognito-idp\.us-east-1\.amazonaws\.com\/us-east-1_[A-Za-z0-9]+$/.test(issuer)
    || !reference(clientId) || !exactHttps(audience) || !exactHttps(redirectUri)
    || typeof scope !== 'string' || (!/^[A-Za-z0-9:/._-]{1,250}\/read$/.test(scope)
      && !(quickReadOnly && scope === 'runops-investigations/invoke'))) return
  return { issuer, clientId, audience, scope, redirectUri }
}

export function oauthBinding(value: unknown, quickReadOnly: boolean): QuickBinding | undefined {
  const connector = connectorBinding(value, quickReadOnly)
  const subject = record(value)?.subject
  if (connector && isCognitoSubject(subject)) return { ...connector, subject }
}

export function isCognitoSubject(value: unknown): value is string {
  return typeof value === 'string' && subjectPattern.test(value)
}

export async function loadWorkspace(): Promise<WorkspaceConfig | undefined> {
  const file = process.env.RUNOPS_WORKSPACE_FILE
  if (!privatePath(file)) return
  try {
    const config = record(await privateJson(file))
    const bound = record(config?.case)
    const account = process.env.RUNOPS_QUICK_ACCOUNT_ID
    if (!account || !/^\d{12}$/.test(account) || !config || !bound || typeof config.ownerQuickUserArn !== 'string'
      || !config.ownerQuickUserArn.startsWith(`arn:aws:quicksight:${process.env.AWS_REGION ?? 'us-east-1'}:${account}:user/`)
      || !reference(bound.key) || !reference(bound.investigationId) || !reference(bound.targetRef) || !observedAt(bound.startUntil)
      || !privatePath(config.ledgerDirectory)) return

    const directory = await lstat(config.ledgerDirectory)
    if (!directory.isDirectory() || (directory.mode & 0o777) !== 0o700 || directory.uid !== process.getuid?.()) return
    const quickReadOnly = config.quickReadOnly === true
    const oauth = oauthBinding(config.oauth, quickReadOnly)
    const managed = record(config.managed)
    const ownerSubject = typeof config.ownerSubject === 'string' && subjectPattern.test(config.ownerSubject)
      ? config.ownerSubject : undefined
    let localReadOnlyPreview: WorkspaceConfig['localReadOnlyPreview']
    if (config.localPreviewOwnerRef !== undefined) {
      const origin = process.env.RUNOPS_QUICK_ALLOWED_ORIGIN
      if (!origin || !/^http:\/\/localhost(?::[0-9]{1,5})?$/.test(origin)
        || typeof config.localPreviewOwnerRef !== 'string' || !subjectPattern.test(config.localPreviewOwnerRef)
        || config.ownerSubject !== undefined || config.oauth !== undefined || config.transportVerified !== false) return
      localReadOnlyPreview = { ownerRef: config.localPreviewOwnerRef, origin }
    }
    return {
      ownerQuickUserArn: config.ownerQuickUserArn,
      ownerSubject,
      localReadOnlyPreview,
      caseKey: bound.key,
      boundCase: { investigationId: bound.investigationId, targetRef: bound.targetRef, question: approvedQuestion },
      startUntil: Date.parse(bound.startUntil),
      ledgerDirectory: config.ledgerDirectory,
      oauth: oauth?.subject === ownerSubject ? oauth : undefined,
      caseReaderModule: privatePath(config.caseReaderModule) ? config.caseReaderModule : undefined,
      caseReceiptFile: privatePath(config.caseReceiptFile) ? config.caseReceiptFile : undefined,
      transportVerified: config.transportVerified === true,
      quickReadOnly,
      fleetFile: privatePath(config.fleetFile) ? config.fleetFile : undefined,
      managed: managed && privatePath(managed.supervisor) && privatePath(managed.supervisorConfig) && privatePath(managed.context)
        ? { supervisor: managed.supervisor, supervisorConfig: managed.supervisorConfig, context: managed.context }
        : undefined,
    }
  } catch {
    return
  }
}

export function scopedProjection(value: unknown, input: Pick<StartInvestigation, 'investigationId' | 'targetRef'>): InvestigationView | undefined {
  const item = record(value)
  if (!item || item.investigationId !== input.investigationId || item.targetRef !== input.targetRef
    || typeof item.status !== 'string' || !caseStatuses.includes(item.status) || !Array.isArray(item.evidence)
    || item.evidence.length > 30) return
  const evidence = item.evidence.flatMap(row => {
    const entry = record(row)
    if (!entry || !reference(entry.evidenceId) || !cleanText(entry.summary) || !observedAt(entry.observedAt)
      || typeof entry.source !== 'string' || !evidenceSources.includes(entry.source)) return []
    const ref: EvidenceRef = {
      evidenceId: entry.evidenceId, source: entry.source as EvidenceRef['source'],
      observedAt: entry.observedAt, summary: entry.summary,
    }
    if (reference(entry.sourceRevision)) ref.sourceRevision = entry.sourceRevision
    return [ref]
  })
  const ids = new Set(evidence.map(entry => entry.evidenceId))
  const proposed = record(item.recommendation)
  let recommendation: InvestigationView['recommendation']
  if (proposed && proposed.investigationId === input.investigationId
    && (proposed.disposition === 'observe' || proposed.disposition === 'ask_for_evidence' || proposed.disposition === 'propose_quarantine')
    && cleanText(proposed.explanation) && Array.isArray(proposed.evidenceIds)
    && proposed.evidenceIds.every(id => typeof id === 'string' && ids.has(id))) {
    recommendation = {
      investigationId: input.investigationId, disposition: proposed.disposition,
      explanation: proposed.explanation, evidenceIds: proposed.evidenceIds,
    }
    if (proposed.explanationOrigin === 'runops_normalized') recommendation.explanationOrigin = 'runops_normalized'
  }
  const allSourcesCited = evidenceSources.every(source => evidence.some(entry => entry.source === source
    && recommendation?.evidenceIds.includes(entry.evidenceId)))
  const status = item.status === 'recommendation_ready' && !allSourcesCited ? 'blocked' : item.status
  if (status === 'blocked') {
    const missing = evidenceSources.filter(source => !evidence.some(entry => entry.source === source))
    recommendation = {
      investigationId: input.investigationId,
      disposition: 'ask_for_evidence',
      explanationOrigin: 'runops_normalized',
      explanation: missing.length ? `Evidence unavailable from ${missing.join(', ')}.` : 'A recommendation with verified citations is unavailable.',
      evidenceIds: evidence.map(entry => entry.evidenceId),
    }
  }
  return {
    investigationId: input.investigationId, targetRef: input.targetRef,
    status: status as InvestigationView['status'], evidence, recommendation,
  }
}

type Investigation = NonNullable<WorkspaceView['investigation']>

async function readCase(config: WorkspaceConfig): Promise<Investigation | undefined> {
  const { caseReaderModule, caseReceiptFile } = config
  const ownerSubject = config.localReadOnlyPreview?.ownerRef ?? config.ownerSubject
  if (!ownerSubject || !caseReaderModule || !caseReceiptFile) return
  try {
    const adapter = await import(/* @vite-ignore */ pathToFileURL(caseReaderModule).href)
    const load = async (key: string) => {
      if (key !== config.caseKey) return
      const staged = record(await privateJson(caseReceiptFile))
      const input = record(staged?.input)
      if (!staged || staged.ownerSubject !== ownerSubject || staged.caseKey !== key
        || input?.targetRef !== config.boundCase.targetRef) return
      return staged
    }
    const read = adapter.createSupervisorCaseReader(load)
    const result = record(await read(ownerSubject, config.caseKey, config.boundCase.investigationId))
    if (result?.caseKey !== config.caseKey) return
    const scoped = scopedProjection(result.view, config.boundCase)
    if (!scoped) return
    const { targetRef: _targetRef, ...view } = scoped
    if (result.source === 'retained_live_bma' && observedAt(result.observedAt)) {
      return { view, source: result.source, observedAt: result.observedAt }
    }
    if (result.source === 'unavailable' && result.observedAt === null && view.evidence.length === 0) {
      return { view, source: result.source, observedAt: null }
    }
  } catch {
    return
  }
}

async function readFleet(config: WorkspaceConfig): Promise<FleetReceipt[]> {
  if (!config.fleetFile) return []
  try {
    const feed = record(await privateJson(config.fleetFile))
    if (feed?.ownerQuickUserArn !== config.ownerQuickUserArn || !Array.isArray(feed.receipts) || feed.receipts.length > 30) return []
    return feed.receipts.flatMap<FleetReceipt>(value => {
      const receipt = record(value)
      if (!receipt || !observedAt(receipt.observedAt)) return []
      if (receipt.source === 'coding_agent_insights') {
        if (receipt.role !== 'Infrastructure verification' || receipt.assignment !== 'RUNOPS'
          || receipt.verifiedSeries !== 6) return []
        return [{
          source: receipt.source, observedAt: receipt.observedAt, role: receipt.role,
          assignment: receipt.assignment, verifiedSeries: receipt.verifiedSeries,
        }]
      }
      if (receipt.targetRef !== config.boundCase.targetRef || !cleanText(receipt.summary)
        || (receipt.source !== 'registry' && receipt.source !== 'runtime_probe')
        || typeof receipt.state !== 'string' || !states.includes(receipt.state)) return []
      return [{
        source: receipt.source,
        observedAt: receipt.observedAt, state: receipt.state as WorkloadReceipt['state'], summary: receipt.summary,
      }]
    })
  } catch {
    return []
  }
}

function ownsQuickCase(config: WorkspaceConfig, ownerSubject: string | undefined): ownerSubject is string {
  return Boolean(ownerSubject && ownerSubject === config.ownerSubject
    && ownerSubject === config.oauth?.subject && !config.localReadOnlyPreview)
}

async function managedBroker(config: WorkspaceConfig, ownerSubject: string | undefined, intendStart: boolean) {
  if (!config.transportVerified || !ownsQuickCase(config, ownerSubject) || (intendStart && config.quickReadOnly)) return
  const { managed, startUntil, ownerQuickUserArn, boundCase, ledgerDirectory, caseKey } = config
  const runtime = intendStart && managed && Date.now() < startUntil ? await loadManagedRuntime(managed) : undefined
  return createManagedInvestigationBroker({
    directory: ledgerDirectory, ownerQuickUserArn, request: { ownerSubject, caseKey, input: boundCase }, startUntil,
    project(value) {
      const item = record(value)
      const view = scopedProjection(value, boundCase)
      if (!view || !item || (view.status !== 'recommendation_ready' && view.status !== 'blocked')
        || view.status !== item.status || view.evidence.length !== (item.evidence as unknown[]).length
        || view.recommendation?.explanationOrigin !== 'runops_normalized') return
      return view
    },
  }, runtime)
}

function managedProjection(progress: ManagedProgress | undefined, input: StartInvestigation): Investigation | undefined {
  if (!progress) return
  if (progress.execution === 'completed') {
    const { targetRef: _targetRef, ...view } = progress.view
    return { view, execution: progress.execution, source: 'managed_bma', observedAt: progress.observedAt }
  }
  const { execution } = progress
  const status = execution === 'accepted' || execution === 'collecting' ? execution : 'blocked'
  return { view: { investigationId: input.investigationId, status, evidence: [] }, execution, source: 'unavailable', observedAt: null }
}

export async function operatorWorkspace(ownerQuickUserArn: string, requestOrigin?: string): Promise<WorkspaceView | undefined> {
  const config = await loadWorkspace()
  if (!config || config.ownerQuickUserArn !== ownerQuickUserArn) return
  if (config.localReadOnlyPreview && requestOrigin !== config.localReadOnlyPreview.origin) return
  const broker = await managedBroker(config, config.ownerSubject, true)
  const [fleet, progress, retained] = await Promise.all([
    readFleet(config), broker?.read().catch((): ManagedProgress => ({ execution: 'uncertain' })), readCase(config),
  ])
  let question: string | undefined
  if (config.quickReadOnly) {
    if (process.env.RUNOPS_QUICK_FIXED_AGENT_ID && ownsQuickCase(config, config.ownerSubject)
      && retained?.source === 'retained_live_bma') question = retainedReadQuestion
  } else if (await broker?.ready().catch(() => false)) {
    question = approvedQuestion
  }
  return {
    fleet,
    localReadOnlyPreview: config.localReadOnlyPreview ? true : undefined,
    investigation: progress ? managedProjection(progress, config.boundCase) : retained,
    retainedInvestigation: progress && retained?.source === 'retained_live_bma' ? retained : undefined,
    stagedPrompt: question ? { investigationId: config.boundCase.investigationId, question } : undefined,
  }
}

export async function readBoundInvestigation(config: WorkspaceConfig, authenticatedOwnerSubject: string) {
  // The historical read uses the verified per-call identity. The transport flag
  // continues to gate the managed broker and cannot enable starts in this mode.
  if (config.quickReadOnly) {
    if (!ownsQuickCase(config, authenticatedOwnerSubject)) return
    const retained = await readCase(config)
    if (retained?.source === 'retained_live_bma') return retained
    return
  }
  const broker = await managedBroker(config, authenticatedOwnerSubject, false)
  return managedProjection(await broker?.read(), config.boundCase)
}

export async function startBoundInvestigation(config: WorkspaceConfig, authenticatedOwnerSubject: string) {
  const broker = await managedBroker(config, authenticatedOwnerSubject, true)
  return managedProjection(await broker?.start(), config.boundCase)
}
