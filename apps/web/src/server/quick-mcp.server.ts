import { createRemoteJWKSet, errors, jwtVerify } from 'jose'
import { isCognitoSubject, loadWorkspace, readBoundInvestigation, record, startBoundInvestigation, type QuickBinding } from './workspace.server.ts'

const protocolVersion = '2025-03-26'
const inputSchema = {
  type: 'object',
  properties: { investigationId: { type: 'string' } },
  required: ['investigationId'],
  additionalProperties: false,
}
export const quickReadTool = {
  name: 'runops_get_investigation',
  description: 'Read recorded status and evidence for the accepted RUNOPS investigation. Include the original observation time.',
  inputSchema,
} as const
const quickRead = { tool: quickReadTool, run: readBoundInvestigation }
const quickStart = {
  tool: { name: 'runops_start_investigation', description: 'Accept the staged RUNOPS investigation for a fresh managed run.', inputSchema },
  run: startBoundInvestigation,
}
const issuerKeys = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

type BearerDenial = 'bearer_missing' | 'bearer_format' | 'audience_missing' | 'audience_mismatch' |
  'issuer_mismatch' | 'subject_mismatch' | 'client_mismatch' | 'token_type' | 'scope_mismatch' |
  'expired' | 'claims_invalid' | 'signing_key' | 'token_verification'

function verificationDenial(error: unknown): BearerDenial {
  if (error instanceof errors.JWTExpired) return 'expired'
  if (error instanceof errors.JWTClaimValidationFailed) {
    if (error.claim === 'aud') return error.reason === 'missing' ? 'audience_missing' : 'audience_mismatch'
    if (error.claim === 'iss') return 'issuer_mismatch'
    if (error.claim === 'sub') return 'subject_mismatch'
    return 'claims_invalid'
  }
  if (error instanceof errors.JWKSTimeout || error instanceof errors.JWKSNoMatchingKey) return 'signing_key'
  return 'token_verification'
}

export async function authorizeQuickBearer(bearer: string | null | undefined, binding: Omit<QuickBinding, 'subject'> & { subject?: string },
  { allowMissingAudience = false, onDenied }: {
    allowMissingAudience?: boolean
    onDenied?: (reason: BearerDenial) => void
  } = {}) {
  const deny = (reason: BearerDenial) => {
    onDenied?.(reason)
    return undefined
  }
  if (!bearer) return deny('bearer_missing')
  const token = bearer?.length && bearer.length <= 8192 && /^Bearer ([\w.-]+)$/i.exec(bearer)?.[1]
  if (!token) return deny('bearer_format')
  const { issuer, audience, subject, clientId, scope } = binding
  const keys = issuerKeys.get(issuer) ?? createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json'), { timeoutDuration: 5000 })
  issuerKeys.set(issuer, keys)
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer, subject, algorithms: ['RS256'], requiredClaims: ['exp', 'iat'],
      ...(allowMissingAudience ? {} : { audience }),
    })
    if (!isCognitoSubject(payload.sub)) return deny('subject_mismatch')
    if (payload.aud !== undefined && payload.aud !== audience) return deny('audience_mismatch')
    if (payload.client_id !== clientId) return deny('client_mismatch')
    if (payload.token_use !== 'access') return deny('token_type')
    if (typeof payload.scope !== 'string' || !payload.scope.split(' ').includes(scope)) return deny('scope_mismatch')
    return payload.sub
  } catch (error) {
    return deny(verificationDenial(error))
  }
}

export function quickCaseMatches(value: unknown, investigationId: string) {
  const args = record(value)
  return Boolean(args && Object.keys(args).length === 1 && args.investigationId === investigationId)
}

export function quickInvestigationResult(result: NonNullable<Awaited<ReturnType<typeof readBoundInvestigation>>>) {
  const { investigationId, status, evidence, recommendation } = result.view
  return { investigationId, status, evidence, recommendation, execution: result.execution, source: result.source, observedAt: result.observedAt }
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

async function boundedJson(request: Request) {
  const reader = request.body?.getReader()
  if (!reader) return
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let total = 0
  let raw = ''
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      total += chunk.value.byteLength
      if (total > 16_384) return
      raw += decoder.decode(chunk.value, { stream: true })
    }
    return record(JSON.parse(raw + decoder.decode()))
  } catch {
    return
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

export async function quickMcp(request: Request): Promise<Response> {
  const config = await loadWorkspace()
  if (!config?.oauth) return json({ error: 'Quick MCP is unavailable.' }, 503)
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(config.oauth.audience).origin) return json({ error: 'Origin denied.' }, 403)
  const authenticatedOwnerSubject = await authorizeQuickBearer(request.headers.get('authorization'), config.oauth)
  if (!authenticatedOwnerSubject) {
    return new Response(null, { status: 401, headers: { 'WWW-Authenticate': 'Bearer', 'Cache-Control': 'no-store' } })
  }
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return json(null, 415)

  const message = await boundedJson(request)
  const id = message?.id
  const hasId = typeof id === 'string' || (typeof id === 'number' && Number.isSafeInteger(id))
  const error = (code: number, text: string) => json({ jsonrpc: '2.0', id: hasId ? id : null, error: { code, message: text } })
  const reply = (result: unknown) => json({ jsonrpc: '2.0', id, result })

  if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') return error(-32600, 'Invalid request.')
  if (message.method === 'notifications/initialized' && id === undefined) return new Response(null, { status: 202 })
  if (!hasId) return error(-32600, 'Invalid request ID.')
  const operations = config.quickReadOnly ? [quickRead] : [quickStart, quickRead]
  switch (message.method) {
    case 'initialize':
      return reply({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'runops-investigations', version: '1.0.0' } })
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: operations.map(operation => operation.tool) })
    case 'tools/call': {
      const params = record(message.params)
      const args = record(params?.arguments)
      const operation = operations.find(operation => operation.tool.name === params?.name)
      if (!operation) return error(-32602, 'Unknown tool.')
      if (!quickCaseMatches(args, config.boundCase.investigationId)) {
        return error(-32602, 'The investigation is unavailable.')
      }
      try {
        const result = await operation.run(config, authenticatedOwnerSubject)
        if (!result) return error(-32000, 'The investigation is unavailable.')
        return reply({ content: [{ type: 'text', text: JSON.stringify(quickInvestigationResult(result)) }] })
      } catch {
        return error(-32000, 'The investigation is unavailable.')
      }
    }
    default:
      return error(-32601, 'Unknown method.')
  }
}
