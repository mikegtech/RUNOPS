import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import type { EvidenceRef, ManagedInvestigationRequest, ManagedInvestigationRunner } from '../../../../packages/contracts/src/index'
import { approvedActivation, type ManagedRuntime } from './managed-investigation.server.ts'

export type ManagedModules = { supervisor: string; supervisorConfig: string; context: string }

type Scope = ManagedInvestigationRequest & { sessionId: string }
type Receipt = { investigationId: string; targetRef: string; sessionId: string; turnId?: string; eventId?: string }
type ContextIdentity = { operatorRef: string; gatewayId: string; targetId: string; targetName: string }
type ContextLease = ContextIdentity & {
  mode: 'single-investigation-lab'
  privateSessionRef: string
  investigationId: string
  targetRef: string
  startsAtMs: number
  expiresAtMs: number
  close(): Promise<void>
}
type ContextHooks = {
  authorize(request: ManagedInvestigationRequest): Promise<unknown>
  bind(scope: Scope & { acceptedExpiresAtMs: number }): Promise<ContextLease>
  verifyEvidence(scope: Scope, evidence: EvidenceRef): Promise<boolean>
  recordPrivateReceipt(request: ManagedInvestigationRequest, receipt: Receipt): Promise<void>
}
type SupervisorDependencies = Omit<ContextHooks, 'authorize' | 'bind'> & {
  bind(scope: Scope): Promise<Pick<ContextLease, 'investigationId' | 'targetRef' | 'startsAtMs' | 'expiresAtMs' | 'close'>
    & { ownerSubject: string; caseKey: string; sessionId: string }>
}

function contextIdentity(value: unknown): ContextIdentity | undefined {
  if (!value || typeof value !== 'object') return
  const { operatorRef, gatewayId, targetId, targetName } = value as Partial<ContextIdentity>
  if (typeof operatorRef === 'string' && operatorRef && typeof gatewayId === 'string' && gatewayId
    && typeof targetId === 'string' && targetId && typeof targetName === 'string' && targetName) {
    return { operatorRef, gatewayId, targetId, targetName }
  }
}

export async function loadManagedRuntime(modules: ManagedModules): Promise<ManagedRuntime | undefined> {
  try {
    const [supervisor, supervisorConfig, context] = await Promise.all([
      import(/* @vite-ignore */ pathToFileURL(modules.supervisor).href),
      import(/* @vite-ignore */ pathToFileURL(modules.supervisorConfig).href),
      import(/* @vite-ignore */ pathToFileURL(modules.context).href),
    ])
    if (typeof supervisor.createBmaInvestigationRunner !== 'function' || typeof supervisorConfig.loadBmaConfig !== 'function'
      || typeof context.authorize !== 'function' || typeof context.bind !== 'function'
      || typeof context.verifyEvidence !== 'function' || typeof context.recordPrivateReceipt !== 'function') return

    const hooks: ContextHooks = context
    const providerConfig: unknown = supervisorConfig.loadBmaConfig(process.env)
    const createRunner: (config: unknown, dependencies: SupervisorDependencies) => ManagedInvestigationRunner =
      supervisor.createBmaInvestigationRunner
    const authorize = async (request: ManagedInvestigationRequest) => {
      const value = await hooks.authorize(request)
      const activation = approvedActivation(value, request)
      const identity = contextIdentity(value)
      if (activation && identity) {
        const bindingRef = createHash('sha256').update(JSON.stringify({ modules, providerConfig, identity })).digest('hex')
        return { ...activation, ...identity, bindingRef }
      }
    }
    return {
      authorize,
      async run(request, admission) {
        const currentActivation = async () => {
          const staged = await authorize(request)
          if (!staged || staged.startsAtMs !== admission.startsAtMs || staged.expiresAtMs !== admission.grantExpiresAtMs
            || staged.bindingRef !== admission.bindingRef || Date.now() >= admission.expiresAtMs) {
            throw new Error('The accepted managed investigation activation is unavailable.')
          }
          return staged
        }
        await currentActivation()
        const run = createRunner(providerConfig, {
          recordPrivateReceipt: hooks.recordPrivateReceipt,
          verifyEvidence: hooks.verifyEvidence,
          async bind(scope) {
            if (scope.ownerSubject !== request.ownerSubject || scope.caseKey !== request.caseKey
              || scope.input.investigationId !== request.input.investigationId || scope.input.targetRef !== request.input.targetRef
              || scope.input.question !== request.input.question || !scope.sessionId) {
              throw new Error('The Supervisor session scope does not match the accepted investigation.')
            }
            const staged = await currentActivation()
            const lease = await hooks.bind({ ...scope, acceptedExpiresAtMs: admission.expiresAtMs })
            try {
              await currentActivation()
              const now = Date.now()
              if (lease.mode !== 'single-investigation-lab' || lease.operatorRef !== staged.operatorRef
                || lease.gatewayId !== staged.gatewayId || lease.targetId !== staged.targetId || lease.targetName !== staged.targetName
                || lease.investigationId !== staged.investigationId || lease.targetRef !== staged.targetRef
                || lease.privateSessionRef !== scope.sessionId || !Number.isSafeInteger(lease.startsAtMs)
                || !Number.isSafeInteger(lease.expiresAtMs) || lease.startsAtMs < staged.startsAtMs
                || lease.startsAtMs > now || lease.expiresAtMs <= now || lease.expiresAtMs > admission.expiresAtMs) {
                throw new Error('The Context lease is outside the managed investigation activation.')
              }
              return {
                ownerSubject: staged.ownerSubject, caseKey: staged.caseKey, sessionId: scope.sessionId,
                investigationId: lease.investigationId, targetRef: lease.targetRef, startsAtMs: lease.startsAtMs,
                expiresAtMs: lease.expiresAtMs, close: () => lease.close(),
              }
            } catch (error) {
              await lease.close()
              throw error
            }
          },
        })
        return run(request)
      },
    }
  } catch {
    return
  }
}
