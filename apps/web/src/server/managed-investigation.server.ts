import { join } from 'node:path'
import type { InvestigationView, ManagedInvestigationRequest } from '../../../../packages/contracts/src/index'
import { createPrivateRecord, missingFile, privateJson } from './private-json.server.ts'

export type ManagedActivation = {
  ownerSubject: string
  caseKey: string
  investigationId: string
  targetRef: string
  startsAtMs: number
  expiresAtMs: number
}

export interface ManagedRuntime {
  authorize(request: ManagedInvestigationRequest): Promise<unknown>
  run(request: ManagedInvestigationRequest, admission: ManagedAdmission): Promise<InvestigationView>
}

export type ManagedAdmission = {
  startsAtMs: number
  expiresAtMs: number
  grantExpiresAtMs: number
  bindingRef: string
}

interface Options {
  directory: string
  ownerQuickUserArn: string
  request: ManagedInvestigationRequest
  startUntil: number
  project(value: unknown): InvestigationView | undefined
}

export type ManagedProgress =
  | { execution: 'accepted' | 'collecting' | 'uncertain' | 'expired' }
  | { execution: 'completed'; view: InvestigationView; observedAt: string }

const maxWindowMs = 10 * 60 * 1000

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

export function approvedActivation(value: unknown, request: ManagedInvestigationRequest): ManagedActivation | undefined {
  const candidate = record(value)
  if (!candidate || candidate.ownerSubject !== request.ownerSubject || candidate.caseKey !== request.caseKey
    || candidate.investigationId !== request.input.investigationId || candidate.targetRef !== request.input.targetRef) return
  const { startsAtMs, expiresAtMs } = candidate
  const now = Date.now()
  if (typeof startsAtMs !== 'number' || typeof expiresAtMs !== 'number'
    || !Number.isSafeInteger(startsAtMs) || !Number.isSafeInteger(expiresAtMs)
    || startsAtMs > now || expiresAtMs <= now || expiresAtMs - startsAtMs > maxWindowMs) return
  return { ownerSubject: request.ownerSubject, caseKey: request.caseKey, investigationId: request.input.investigationId,
    targetRef: request.input.targetRef, startsAtMs, expiresAtMs }
}

async function readRecord(path: string) {
  try {
    const value = record(await privateJson(path))
    if (!value) throw new Error('Managed investigation ledger entry is invalid.')
    return value
  } catch (error) {
    if (!missingFile(error)) throw error
  }
}

export function createManagedInvestigationBroker(options: Options, runtime?: ManagedRuntime) {
  const { directory, ownerQuickUserArn, request, startUntil, project } = options
  const { ownerSubject, caseKey, input } = request
  const { investigationId, targetRef, question } = input
  // The private ledger belongs to one staged lab operation across all app processes.
  const path = (suffix: string) => join(directory, `managed-${suffix}.json`)
  const scope = { ownerQuickUserArn, ownerSubject, caseKey, investigationId, targetRef, question }
  const matches = (item: Record<string, unknown>) => Object.entries(scope).every(([key, value]) => item[key] === value)

  async function admission(): Promise<ManagedAdmission | undefined> {
    if (!runtime || Date.now() >= startUntil) return
    try {
      const grant = record(await runtime.authorize(request))
      const activation = approvedActivation(grant, request)
      if (activation && typeof grant?.bindingRef === 'string' && /^[0-9a-f]{64}$/.test(grant.bindingRef) && Date.now() < startUntil) {
        return {
          startsAtMs: activation.startsAtMs, expiresAtMs: Math.min(activation.expiresAtMs, startUntil),
          grantExpiresAtMs: activation.expiresAtMs, bindingRef: grant.bindingRef,
        }
      }
    } catch {
      return
    }
  }

  async function accepted(): Promise<ManagedAdmission | undefined> {
    const entry = await readRecord(path('accepted'))
    if (!entry) return
    const { startsAtMs, expiresAtMs, grantExpiresAtMs, bindingRef } = entry
    if (!matches(entry) || typeof startsAtMs !== 'number' || typeof expiresAtMs !== 'number'
      || typeof grantExpiresAtMs !== 'number' || typeof bindingRef !== 'string' || !/^[0-9a-f]{64}$/.test(bindingRef)
      || !Number.isSafeInteger(startsAtMs) || !Number.isSafeInteger(expiresAtMs) || !Number.isSafeInteger(grantExpiresAtMs)
      || expiresAtMs <= startsAtMs || expiresAtMs > grantExpiresAtMs || grantExpiresAtMs - startsAtMs > maxWindowMs) {
      throw new Error('Managed investigation acceptance is out of scope.')
    }
    return { startsAtMs, expiresAtMs, grantExpiresAtMs, bindingRef }
  }

  async function read(): Promise<ManagedProgress | undefined> {
    const entry = await accepted()
    if (!entry) return
    const result = await readRecord(path('outcome'))
    const claim = await readRecord(path('claimed'))
    if (claim && !matches(claim)) throw new Error('Managed investigation claim is out of scope.')
    if (result) {
      if (!claim || !matches(result)) throw new Error('Managed investigation outcome is out of scope.')
      if (result.execution === 'expired' || result.execution === 'uncertain') return { execution: result.execution }
      const view = project(result.view)
      if (result.execution !== 'completed' || !view || typeof result.observedAt !== 'string'
        || !Number.isFinite(Date.parse(result.observedAt))) throw new Error('Managed investigation result is invalid.')
      return { execution: 'completed', view, observedAt: result.observedAt }
    }
    const expired = Date.now() >= Math.min(entry.expiresAtMs, startUntil)
    return { execution: claim ? (expired ? 'uncertain' : 'collecting') : (expired ? 'expired' : 'accepted') }
  }

  async function dispatch(entry: ManagedAdmission) {
    if (!runtime || await readRecord(path('claimed'))) return
    const current = await admission()
    if (!current || current.startsAtMs !== entry.startsAtMs || current.expiresAtMs !== entry.expiresAtMs
      || current.grantExpiresAtMs !== entry.grantExpiresAtMs || current.bindingRef !== entry.bindingRef) return
    if (!await createPrivateRecord(directory, path('claimed'), scope)) return
    let result: ManagedProgress = { execution: 'uncertain' }
    try {
      if (Date.now() >= current.expiresAtMs) {
        result = { execution: 'expired' }
      } else {
        const view = project(await runtime.run(request, entry))
        if (view) result = { execution: 'completed', view, observedAt: new Date().toISOString() }
      }
    } catch {
      // A claimed request may already have reached the provider.
    }
    await createPrivateRecord(directory, path('outcome'), { ...scope, ...result })
  }

  async function start(): Promise<ManagedProgress | undefined> {
    let entry = await accepted()
    if (!entry) {
      const current = await admission()
      if (!current) return
      if (await createPrivateRecord(directory, path('accepted'), { ...scope, ...current })) {
        setImmediate(() => void dispatch(current).catch(() => undefined))
        return { execution: 'accepted' }
      }
      entry = await accepted()
    }
    const progress = await read()
    if (entry && progress?.execution === 'accepted') {
      // An authenticated start replay can resume an unclaimed acceptance after a restart.
      const queued = entry
      setImmediate(() => void dispatch(queued).catch(() => undefined))
    }
    return progress
  }

  async function ready() {
    if (await accepted()) return false
    return Boolean(await admission())
  }

  return { start, read, ready }
}
