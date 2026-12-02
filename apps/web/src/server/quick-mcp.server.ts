import { createRemoteJWKSet, jwtVerify } from 'jose'
import { loadWorkspace, readBoundInvestigation, record, startBoundInvestigation, type QuickBinding } from './workspace.server.ts'

const protocolVersion = '2025-03-26'
const methods = {
  runops_start_investigation: startBoundInvestigation,
  runops_get_investigation: readBoundInvestigation,
}
const inputSchema = {
  type: 'object',
  properties: { investigationId: { type: 'string' } },
  required: ['investigationId'],
  additionalProperties: false,
}
const tools = [
  { name: 'runops_start_investigation', description: 'Accept the staged RUNOPS investigation for a fresh managed run.', inputSchema },
  { name: 'runops_get_investigation', description: 'Read evidence and status for the accepted RUNOPS investigation.', inputSchema },
]
const issuerKeys = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

async function authorize(request: Request, binding: QuickBinding) {
  const bearer = request.headers.get('authorization')
  const token = bearer?.length && bearer.length <= 8192 && /^Bearer ([\w.-]+)$/i.exec(bearer)?.[1]
  if (!token) return
  const { issuer, audience, subject, clientId, scope } = binding
  const keys = issuerKeys.get(issuer) ?? createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json'), { timeoutDuration: 5000 })
  issuerKeys.set(issuer, keys)
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer, audience, subject, algorithms: ['RS256'], requiredClaims: ['exp', 'iat'],
    })
    if (payload.sub === subject && payload.aud === audience && payload.client_id === clientId && payload.token_use === 'access'
      && typeof payload.scope === 'string' && payload.scope.split(' ').includes(scope)) return payload.sub
  } catch {
    return
  }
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
  const authenticatedOwnerSubject = await authorize(request, config.oauth)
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
  switch (message.method) {
    case 'initialize':
      return reply({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'runops-investigations', version: '1.0.0' } })
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools })
    case 'tools/call': {
      const params = record(message.params)
      const args = record(params?.arguments)
      const name = params?.name
      if (typeof name !== 'string' || !Object.hasOwn(methods, name)) return error(-32602, 'Unknown tool.')
      if (!args || Object.keys(args).length !== 1 || args.investigationId !== config.boundCase.investigationId) {
        return error(-32602, 'The investigation is unavailable.')
      }
      try {
        const result = await methods[name as keyof typeof methods](config, authenticatedOwnerSubject)
        if (!result) return error(-32000, 'The investigation is unavailable.')
        const { investigationId, status, evidence, recommendation } = result.view
        return reply({ content: [{ type: 'text', text: JSON.stringify({
          investigationId, status, evidence, recommendation, execution: result.execution,
          source: result.source, observedAt: result.observedAt,
        }) }] })
      } catch {
        return error(-32000, 'The investigation is unavailable.')
      }
    }
    default:
      return error(-32601, 'Unknown method.')
  }
}
