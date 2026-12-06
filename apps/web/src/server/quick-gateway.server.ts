import { randomUUID, sign, verify, type KeyObject } from 'node:crypto'
import { authorizeQuickBearer, quickCaseMatches, quickInvestigationResult, quickReadTool } from './quick-mcp.server.ts'
import { investigationReference } from './showcase-case.server.ts'
import { validShowcaseTicket } from './hosted-state.server.ts'
import { loadWorkspace, readBoundInvestigation, record, isCognitoSubject, type QuickBinding } from './workspace.server.ts'

export const quickReadTargetName = 'runops-read'
export const quickReadGatewayTool = `${quickReadTargetName}___${quickReadTool.name}`
export const showcaseReadTargetName = 'runops-assigned-read'
export const showcaseReadGatewayTool = `${showcaseReadTargetName}___${quickReadTool.name}`
export const quickProofHeader = 'x-runops-read-proof'
const proofLifetime = 20
const discoveryMethods = new Set(['initialize', 'notifications/initialized', 'ping', 'tools/list', 'prompts/list',
  'resources/list', 'resources/templates/list'])
const mcpVersions = new Set(['2025-03-26', '2025-06-18', '2025-11-25', '2026-07-28'])

type Audit = (outcome: Record<string, string | number | boolean>) => void
type ProofScope = { subject: string; investigationId: string; gatewayResource: string; ticket?: string }
type TargetScope = ProofScope & { gatewayId: string }
type ShowcaseTargetScope = Pick<TargetScope, 'gatewayResource' | 'gatewayId'>
type Connector = Omit<QuickBinding, 'subject'> & { subject?: string }

function header(headers: unknown, name: string) {
  const matching = Object.entries(record(headers) ?? {}).filter(([key]) => key.toLowerCase() === name)
  if (matching.length === 1 && typeof matching[0][1] === 'string') return matching[0][1]
}

function protocolVersion(value: unknown) {
  return typeof value === 'string' && mcpVersions.has(value) ? value : 'unreported'
}

function signedProof(scope: ProofScope, tool: string, key: KeyObject) {
  const iat = Math.floor(Date.now() / 1000)
  const data = Buffer.from(JSON.stringify({
    v: 2, sub: scope.subject, tool, investigationId: scope.investigationId, aud: scope.gatewayResource,
    ticket: scope.ticket, jti: randomUUID(), iat, exp: iat + proofLifetime,
  }))
  return data.toString('base64url') + '.' + sign(null, data, key).toString('base64url')
}

function verifyProof(encoded: string | undefined, scope: Omit<ProofScope, 'subject'> & { subject?: string }, tool: string, key: KeyObject) {
  if (!encoded || encoded.length > 1800 || !/^[\w-]+\.[\w-]+$/.test(encoded)) return
  try {
    const [raw, digest] = encoded.split('.')
    const data = Buffer.from(raw, 'base64url')
    if (!verify(null, data, key, Buffer.from(digest, 'base64url'))) return
    const proof = record(JSON.parse(data.toString()))
    const now = Math.floor(Date.now() / 1000)
    if (!proof || proof.v !== 2 || !isCognitoSubject(proof.sub) || (scope.subject !== undefined && proof.sub !== scope.subject) || proof.tool !== tool || proof.aud !== scope.gatewayResource
      || proof.investigationId !== scope.investigationId || proof.ticket !== scope.ticket || typeof proof.jti !== 'string'
      || !/^[0-9a-f-]{36}$/.test(proof.jti) || typeof proof.iat !== 'number' || !Number.isInteger(proof.iat)
      || proof.iat > now || proof.exp !== proof.iat + proofLifetime || proof.exp <= now) return
    return { subject: proof.sub, receipt: proof.jti, expiresAt: proof.exp }
  } catch {
    return
  }
}

function response(mcp: object) {
  return { interceptorOutputVersion: '1.0', mcp }
}

function reject(id: unknown, audit: Audit, reason: string, tokenCheck?: string) {
  audit({ event: 'quick_read_ingress_denied', reason, ...(tokenCheck ? { tokenCheck } : {}) })
  return response({ transformedGatewayResponse: {
    statusCode: 403, body: { jsonrpc: '2.0', id: typeof id === 'string' || typeof id === 'number' ? id : null,
      error: { code: -32000, message: 'The investigation is unavailable.' } },
  } })
}

export function createQuickReadInterceptor(binding: QuickBinding, investigationId: string, signingKey: KeyObject, audit: Audit,
  allowMissingAudience = false) {
  if (allowMissingAudience && binding.scope !== 'runops-investigations/invoke') {
    throw new Error('The Quick compatibility policy requires the dedicated invoke scope.')
  }
  return readInterceptor(binding, investigationId, signingKey, audit, 'legacy', allowMissingAudience)
}

export function createShowcaseReadInterceptor(binding: Omit<QuickBinding, 'subject'>, signingKey: KeyObject, audit: Audit) {
  return readInterceptor(binding, undefined, signingKey, audit, 'showcase', false)
}

function ticketArguments(value: unknown) {
  const args = record(value)
  if (args && Object.keys(args).length === 2 && investigationReference(args.investigationId) && typeof args.readTicket === 'string'
    && validShowcaseTicket.test(args.readTicket)) return { investigationId: args.investigationId, ticket: args.readTicket }
}

function readInterceptor(binding: Connector, legacyInvestigationId: string | undefined, signingKey: KeyObject, audit: Audit,
  mode: 'legacy' | 'showcase', allowMissingAudience: boolean) {
  const tool = mode === 'showcase' ? showcaseReadGatewayTool : quickReadGatewayTool
  return async (event: unknown) => {
    const input = record(event)
    const mcp = record(input?.mcp)
    const request = record(mcp?.gatewayRequest)
    const body = record(request?.body)
    if (input?.interceptorInputVersion !== '1.0' || !body || body.jsonrpc !== '2.0') return reject(body?.id, audit, 'invalid_request')
    const observed = record(mcp?.gatewayResponse)
    if (observed) {
      const result = record(record(observed.body)?.result)
      const status = typeof observed.statusCode === 'number' ? observed.statusCode : 0
      if (body.method === 'initialize' || body.method === 'notifications/initialized') {
        audit({ event: 'quick_read_handshake_response', method: body.method, httpStatus: status,
          protocolVersion: protocolVersion(result?.protocolVersion), mcpError: Boolean(record(observed.body)?.error) })
      }
      if (body.method === 'tools/list') {
        const tools = Array.isArray(result?.tools) ? result.tools : undefined
        audit({ event: 'quick_read_discovery', httpStatus: status,
          toolCount: tools?.length ?? -1, exactReadTool: tools?.length === 1 && record(tools[0])?.name === tool })
      }
      // Use the MCP pass-through envelope. Leave the Gateway's transport
      // headers alone, including those on bodyless notifications.
      return response({ transformedGatewayResponse: {
        statusCode: status || 200,
        ...(observed.body == null ? {} : { body: observed.body }),
      } })
    }

    let tokenCheck: string | undefined
    const subject = await authorizeQuickBearer(header(request?.headers, 'authorization'), binding, {
      allowMissingAudience,
      onDenied: reason => { tokenCheck = reason },
    })
    if (!subject) return reject(body.id, audit, 'operator_token', tokenCheck)
    if (body.method === 'tools/call') {
      const params = record(body.params)
      const args = mode === 'showcase' ? ticketArguments(params?.arguments)
        : legacyInvestigationId && quickCaseMatches(params?.arguments, legacyInvestigationId)
          ? { investigationId: legacyInvestigationId, ticket: undefined } : undefined
      if (params?.name !== tool || !args) {
        return reject(body.id, audit, 'tool_or_case')
      }
      const proof = signedProof({ subject, ...args, gatewayResource: binding.audience }, tool, signingKey)
      return response({ transformedGatewayRequest: { body, headers: { [quickProofHeader]: proof } } })
    }
    if (typeof body.method !== 'string' || !discoveryMethods.has(body.method)) {
      return reject(body.id, audit, 'method')
    }
    if (body.method === 'initialize' || body.method === 'notifications/initialized' || body.method === 'tools/list') {
      audit({ event: 'quick_read_handshake_request', method: body.method,
        protocolVersion: protocolVersion(record(body.params)?.protocolVersion) })
    }
    return response({ transformedGatewayRequest: { body } })
  }
}

function propagatedHeaders(value: unknown) {
  if (typeof value !== 'string') return record(value)
  if (value.length > 8000) return
  try {
    return record(JSON.parse(value))
  } catch {
    return
  }
}

export function createQuickReadTarget(scope: TargetScope, verificationKey: KeyObject,
  claimReceipt: (receipt: string, expiresAt: number) => Promise<boolean>, audit: Audit,
  workspace: typeof loadWorkspace = loadWorkspace) {
  return readTarget(scope, verificationKey, audit, 'legacy', async proof => {
    const config = await workspace()
    if (!config?.quickReadOnly || config.ownerSubject !== scope.subject || config.oauth?.audience !== scope.gatewayResource
      || config.boundCase.investigationId !== scope.investigationId) return
    if (!await claimReceipt(proof.receipt, proof.expiresAt)) {
      audit({ event: 'quick_read_target_denied', reason: 'replay' })
      return
    }
    return readBoundInvestigation(config, scope.subject)
  })
}

type RetainedRead = Awaited<ReturnType<typeof readBoundInvestigation>>

export function createShowcaseReadTarget(scope: ShowcaseTargetScope, verificationKey: KeyObject, audit: Audit,
  consumeAndRead: (subject: string, investigationId: string, ticket: string) => Promise<RetainedRead>) {
  return readTarget(scope, verificationKey, audit, 'showcase',
    (proof, investigationId, ticket) => ticket ? consumeAndRead(proof.subject, investigationId, ticket) : Promise.resolve(undefined))
}

function readTarget(scope: ShowcaseTargetScope & Partial<Pick<TargetScope, 'subject' | 'investigationId'>>,
  verificationKey: KeyObject, audit: Audit, mode: 'legacy' | 'showcase',
  lookup: (proof: NonNullable<ReturnType<typeof verifyProof>>, investigationId: string, ticket?: string) => Promise<RetainedRead>) {
  if (!scope.gatewayId || !/^[A-Za-z0-9_-]{1,128}$/.test(scope.gatewayId)) throw new Error('Expected Gateway ID is unavailable.')
  const tool = mode === 'showcase' ? showcaseReadGatewayTool : quickReadGatewayTool
  return async (input: unknown, context: unknown) => {
    const custom = record(record(record(context)?.clientContext)?.custom)
    const unavailable = { error: 'The investigation is unavailable.' }
    if (custom?.bedrockAgentCoreGatewayId !== scope.gatewayId) {
      audit({ event: 'quick_read_target_denied', reason: 'invoking_gateway' })
      return unavailable
    }
    const args = mode === 'showcase' ? ticketArguments(input) : scope.investigationId && quickCaseMatches(input, scope.investigationId)
      ? { investigationId: scope.investigationId, ticket: undefined } : undefined
    const proof = args && verifyProof(header(propagatedHeaders(custom?.bedrockAgentCorePropagatedHeaders), quickProofHeader),
      { ...scope, ...args }, tool, verificationKey)
    if (custom?.bedrockAgentCoreMessageVersion !== '1.0' || custom.bedrockAgentCoreToolName !== tool
      || !args || !proof) {
      audit({ event: 'quick_read_target_denied', reason: 'tool_case_or_proof' })
      return unavailable
    }
    try {
      const result = await lookup(proof, args.investigationId, args.ticket)
      if (!result || result.view.investigationId !== args.investigationId || result.source !== 'retained_live_bma' || (!result.view.evidence.length
        && (result.view.status !== 'blocked' || result.view.recommendation?.disposition !== 'ask_for_evidence'))) return unavailable
      audit({ event: 'quick_read_returned', receipt: proof.receipt, ...(mode === 'showcase' ? { investigationId: args.investigationId } : {}), source: result.source,
        status: result.view.status, evidenceCount: result.view.evidence.length })
      return { ...quickInvestigationResult(result), readReceipt: proof.receipt }
    } catch {
      audit({ event: 'quick_read_target_unavailable' })
      return unavailable
    }
  }
}
