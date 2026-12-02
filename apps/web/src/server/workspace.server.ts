import { constants } from 'node:fs'
import { open, lstat, link, writeFile, unlink } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import type { EvidenceRef, InvestigationView, StartInvestigation } from '../../../../packages/contracts/src/index'
import type { FleetReceipt, WorkloadReceipt, WorkspaceView } from '../workspace'

export const approvedQuestion = 'What does the current evidence indicate for the RUNOPS demonstration workload?'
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
  fleetFile?: string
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

async function privateJson(path: string): Promise<unknown> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = await file.stat()
    if (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.uid !== process.getuid?.() || info.size > 128 * 1024) {
      throw new Error('Private workspace file unavailable')
    }
    return JSON.parse(await file.readFile('utf8'))
  } finally {
    await file.close()
  }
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

function oauthBinding(value: unknown): QuickBinding | undefined {
  const item = record(value)
  if (!item) return
  const { issuer, clientId, audience, scope, subject, redirectUri } = item
  if (!exactHttps(issuer) || !/^https:\/\/(?:issuer-)?cognito-idp\.us-east-1\.amazonaws\.com\/us-east-1_[A-Za-z0-9]+$/.test(issuer)
    || !reference(clientId) || !exactHttps(audience) || !exactHttps(redirectUri)
    || typeof scope !== 'string' || !/^[A-Za-z0-9:/._-]{1,250}\/read$/.test(scope)
    || typeof subject !== 'string' || !subjectPattern.test(subject)) return
  return { issuer, clientId, audience, scope, subject, redirectUri }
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
    const oauth = oauthBinding(config.oauth)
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
      fleetFile: privatePath(config.fleetFile) ? config.fleetFile : undefined,
    }
  } catch {
    return
  }
}

function scopedProjection(value: unknown, input: StartInvestigation): InvestigationView | undefined {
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
  }
  if (item.status === 'recommendation_ready' && (!recommendation
    || !evidenceSources.every(source => evidence.some(entry => entry.source === source && recommendation.evidenceIds.includes(entry.evidenceId))))) {
    return { investigationId: input.investigationId, targetRef: input.targetRef, status: 'blocked', evidence }
  }
  return {
    investigationId: input.investigationId, targetRef: input.targetRef,
    status: item.status as InvestigationView['status'], evidence, recommendation,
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

function acceptancePath(config: WorkspaceConfig) {
  return join(config.ledgerDirectory, `${config.boundCase.investigationId}.accepted.json`)
}

async function acceptedByOwner(config: WorkspaceConfig) {
  try {
    const entry = record(await privateJson(acceptancePath(config)))
    return entry?.ownerSubject === config.ownerSubject && entry?.ownerQuickUserArn === config.ownerQuickUserArn
      && entry?.caseKey === config.caseKey && entry?.targetRef === config.boundCase.targetRef
      && entry?.investigationId === config.boundCase.investigationId
  } catch {
    return false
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

export function canStart(config: WorkspaceConfig) {
  return Boolean(config.oauth && config.transportVerified && config.caseReaderModule && config.caseReceiptFile
    && config.startUntil > Date.now())
}

export async function operatorWorkspace(ownerQuickUserArn: string, requestOrigin?: string): Promise<WorkspaceView | undefined> {
  const config = await loadWorkspace()
  if (!config || config.ownerQuickUserArn !== ownerQuickUserArn) return
  if (config.localReadOnlyPreview && requestOrigin !== config.localReadOnlyPreview.origin) return
  const [fleet, investigation] = await Promise.all([readFleet(config), readCase(config)])
  return {
    fleet,
    localReadOnlyPreview: config.localReadOnlyPreview ? true : undefined,
    investigation,
    stagedPrompt: investigation && canStart(config)
      ? { investigationId: config.boundCase.investigationId, question: approvedQuestion } : undefined,
  }
}

export async function readBoundInvestigation(config: WorkspaceConfig): Promise<Investigation | undefined> {
  if (!config.transportVerified || !await acceptedByOwner(config)) return
  return readCase(config)
}

export async function startBoundInvestigation(config: WorkspaceConfig): Promise<Investigation | undefined> {
  if (!canStart(config)) return
  const result = await readCase(config)
  if (!result || !canStart(config)) return
  const temporary = join(config.ledgerDirectory, `accept-${randomUUID()}.tmp`)
  await writeFile(temporary, JSON.stringify({
    ownerSubject: config.ownerSubject, ownerQuickUserArn: config.ownerQuickUserArn,
    caseKey: config.caseKey, investigationId: config.boundCase.investigationId,
    targetRef: config.boundCase.targetRef, acceptedAt: new Date().toISOString(),
  }), { flag: 'wx', mode: 0o600, flush: true })
  try {
    await link(temporary, acceptancePath(config))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    if (!await acceptedByOwner(config)) return
  } finally {
    await unlink(temporary)
  }
  return result
}
