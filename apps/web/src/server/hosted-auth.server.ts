import { createHash, randomBytes } from 'node:crypto'
import { createRemoteJWKSet, customFetch, jwtVerify, type JWTPayload } from 'jose'
import { stateKey, type HostedState } from './hosted-state.server.ts'
import { isDestination, routePath } from '../product/routes.ts'

export const hostedPrefix = '/workspace'
const transactionCookie = '__Host-runops_login'
const ttl = 300_000
const opaque = () => randomBytes(32).toString('base64url')
const opaqueValue = /^[A-Za-z0-9_-]{43}$/

export interface HostedIdentity {
  owner: string
  displayName?: string
  quickUserArn: string
  issuer: string
  subject: string
}

interface HostedConfig {
  origin: string
  upstreamOrigin?: string
  domain: string
  issuer: string
  clientId: string
  provider: string
  operators: Map<string, HostedIdentity>
}

export function quickUserInAccount(arn: unknown, env = process.env): arn is string {
  const account = env.RUNOPS_QUICK_ACCOUNT_ID
  const region = env.AWS_REGION ?? 'us-east-1'
  return typeof arn === 'string' && Boolean(account && /^[0-9]{12}$/.test(account))
    && arn.startsWith(`arn:aws:quicksight:${region}:${account}:user/`)
    && /^[^/\s]+\/[^\s/]+$/.test(arn.slice(arn.indexOf(':user/') + 6))
}

export function quickFrameOrigin() {
  const origin = process.env.RUNOPS_QUICK_FRAME_ORIGIN
  if (origin && /^https:\/\/(?:[a-z0-9-]+\.)?quicksight\.aws\.amazon\.com$/.test(origin)) return origin
}

export function hostedConfig(env = process.env): HostedConfig | undefined {
  const { RUNOPS_HOSTED_OPERATOR, RUNOPS_QUICK_ALLOWED_ORIGIN: origin, RUNOPS_COGNITO_DOMAIN: domain,
    RUNOPS_COGNITO_ISSUER: issuer, RUNOPS_COGNITO_CLIENT_ID: clientId, RUNOPS_COGNITO_PROVIDER: provider,
    RUNOPS_HOSTED_UPSTREAM_ORIGIN: upstreamOrigin } = env
  if (RUNOPS_HOSTED_OPERATOR !== '1' || !origin || !domain || !issuer || !clientId || !provider) return
  try {
    const pool = /^https:\/\/cognito-idp\.([a-z0-9-]+)\.amazonaws\.com\/([a-z0-9-]+)_[A-Za-z0-9]+$/.exec(issuer)
    const login = /^https:\/\/[a-z0-9-]+\.auth\.([a-z0-9-]+)\.amazoncognito\.com$/.exec(domain)
    const app = new URL(origin)
    if (app.protocol !== 'https:' || app.origin !== origin || !pool || !login || pool[1] !== pool[2] || pool[1] !== login[1]
      || !/^[a-z0-9]{1,128}$/.test(clientId) || !/^[A-Za-z0-9_\-]{1,32}$/.test(provider)) return
    if (upstreamOrigin && !/^https:\/\/[a-z0-9]+\.lambda-url\.[a-z0-9-]+\.on\.aws$/.test(upstreamOrigin)) return

    const configured: unknown = JSON.parse(env.RUNOPS_HOSTED_OPERATORS ?? '')
    if (!Array.isArray(configured)) return
    const operators = new Map<string, HostedIdentity>()
    const owners = new Set<string>()
    const users = new Set<string>()
    for (const entry of configured) {
      if (!entry || typeof entry !== 'object') return
      const { iss, sub, operatorRef, quickUserArn, displayName } = entry
      if (iss !== issuer || typeof sub !== 'string' || !/^[\w-]{1,128}$/.test(sub) || typeof operatorRef !== 'string'
        || !/^[\w-]{1,128}$/.test(operatorRef) || !quickUserInAccount(quickUserArn, env)
        || operators.has(sub) || owners.has(operatorRef) || users.has(quickUserArn)) return
      if (displayName !== undefined && (typeof displayName !== 'string' || !displayName.trim()
        || displayName.length > 128 || /[\p{Cc}\p{Cf}]/u.test(displayName))) return
      operators.set(sub, { owner: operatorRef, quickUserArn, issuer, subject: sub,
        ...(displayName === undefined ? {} : { displayName: displayName.trim() }) })
      owners.add(operatorRef)
      users.add(quickUserArn)
    }
    return { origin, upstreamOrigin, domain, issuer, clientId, provider, operators }
  } catch {
    return
  }
}

export function hostMatches(request: Request, config: HostedConfig, path: string) {
  const url = new URL(request.url)
  return approvedHost(url, config) && url.pathname === hostedPrefix + path
}

export function approvedHost(url: URL, config: HostedConfig) {
  return url.origin === config.origin || url.origin === config.upstreamOrigin
}

function transactionValue(request: Request) {
  const tokens = request.headers.get('cookie')?.split(';').map(part => part.trim())
    .filter(part => part.startsWith(transactionCookie + '='))
  const value = tokens?.length === 1 ? tokens[0]!.slice(transactionCookie.length + 1) : undefined
  return value && opaqueValue.test(value) ? value : undefined
}

export function transactionCookieValue(value = '', maxAge = 0) {
  return `${transactionCookie}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`
}

function redirect(location: string, cookie?: string) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' })
  if (cookie) headers.set('Set-Cookie', cookie)
  return new Response(null, { status: 303, headers })
}

function validProvider(identities: JWTPayload['identities'], provider: string) {
  try {
    const entries: unknown = typeof identities === 'string' ? JSON.parse(identities) : identities
    return Array.isArray(entries) && entries.some(entry => entry && entry.providerName === provider && entry.providerType === 'OIDC')
  } catch {
    return false
  }
}

type Transaction = {
  verifier: string; nonce: string; state: string; configKey: string
  returnPath?: string
  phase: 'started' | 'verifying' | 'ready'; identity?: HostedIdentity; identityExpiresAt?: number
}

function workspacePath(value: unknown) {
  const root = hostedPrefix + '/'
  if (typeof value !== 'string' || value.length > 512 || !value.startsWith(root)) return root
  const [section, record, ...rest] = value.slice(root.length).split('/')
  if (!isDestination(section) || rest.length) return root
  if (!record) return root + section
  try {
    const id = decodeURIComponent(record)
    if (/[\/\\\p{Cc}]/u.test(id) || id === '.' || id === '..') return root
    return hostedPrefix + routePath({ section, record: id })
  } catch { return root }
}

export function authorizedReturnPath(requested: unknown, assigned: string | readonly string[] = []) {
  const path = workspacePath(requested)
  const investigations = hostedPrefix + '/investigations'
  const ids = typeof assigned === 'string' ? [assigned] : assigned
  if (path.startsWith(investigations + '/') && !ids.some(id => path === investigations + '/' + encodeURIComponent(id))) return investigations
  return path
}

export function createHostedLogin(store: HostedState, fetcher: typeof fetch = fetch, now = Date.now) {
  let keys: { issuer: string; get: ReturnType<typeof createRemoteJWKSet> } | undefined
  const configKey = (config: HostedConfig) => JSON.stringify([config.origin, config.upstreamOrigin, config.domain, config.issuer, config.clientId, config.provider])

  async function cancel(request: Request) {
    const token = transactionValue(request)
    if (token) await store.remove(stateKey('login', token))
  }

  async function start(request: Request, config: HostedConfig, requestedPath?: unknown) {
    if (!hostMatches(request, config, '/api/experience') || request.headers.get('origin') !== config.origin) return unavailable()
    await cancel(request)
    const token = opaque()
    const transaction: Transaction = { verifier: opaque(), nonce: opaque(), state: opaque(),
      phase: 'started', configKey: configKey(config), returnPath: workspacePath(requestedPath) }
    if (!await store.put(stateKey('login', token), { value: transaction, revision: opaque(), expiresAt: now() + ttl })) return unavailable()
    const authorize = new URL('/oauth2/authorize', config.domain)
    authorize.search = new URLSearchParams({ response_type: 'code', scope: 'openid', identity_provider: config.provider,
      client_id: config.clientId, redirect_uri: config.origin + hostedPrefix + '/auth/callback', nonce: transaction.nonce,
      state: transaction.state, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(transaction.verifier).digest('base64url'),
    }).toString()
    return Response.json({ authorizationUrl: authorize.href }, { headers: { 'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer', 'Set-Cookie': transactionCookieValue(token, ttl / 1000) } })
  }

  async function callback(request: Request, config: HostedConfig) {
    if (!hostMatches(request, config, '/auth/callback')) return unavailable()
    const reject = (returnPath?: string) => redirect(hostedPrefix + '/signed-out?reason=sign-in'
      + (returnPath && returnPath !== hostedPrefix + '/' ? '#' + returnPath : ''))
    const token = transactionValue(request)
    if (!token) return reject()
    const key = stateKey('login', token)
    const record = await store.read<Transaction>(key)
    const transaction = record?.value
    const params = new URL(request.url).searchParams
    if (!record || !transaction || transaction.phase !== 'started' || record.expiresAt <= now()
      || transaction.configKey !== configKey(config) || params.getAll('state').length !== 1 || params.get('state') !== transaction.state) return reject()
    const code = params.get('code')
    if (!code || code.length > 4096 || params.has('error') || params.getAll('code').length !== 1) {
      await store.remove(key, record.revision)
      return reject(transaction.returnPath)
    }
    const claim = { ...record, revision: opaque(), value: { ...transaction, phase: 'verifying' as const } }
    if (!await store.put(key, claim, record.revision)) return reject()
    try {
      const response = await fetcher(new URL('/oauth2/token', config.domain), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code',
          client_id: config.clientId, redirect_uri: config.origin + hostedPrefix + '/auth/callback', code, code_verifier: transaction.verifier }) })
      if (!response.ok) throw new Error('Token response rejected')
      const result = await response.json()
      if (typeof result.id_token !== 'string' || result.id_token.length > 16_384) throw new Error('Identity token unavailable')
      if (keys?.issuer !== config.issuer) keys = { issuer: config.issuer,
        get: createRemoteJWKSet(new URL(config.issuer + '/.well-known/jwks.json'), { [customFetch]: fetcher, timeoutDuration: 5000 }) }
      const { payload } = await jwtVerify(result.id_token, keys.get, { issuer: config.issuer, audience: config.clientId,
        algorithms: ['RS256'], requiredClaims: ['sub', 'exp', 'iat', 'nonce'], maxTokenAge: '5 minutes', currentDate: new Date(now()) })
      if (typeof payload.sub !== 'string' || !payload.sub || payload.aud !== config.clientId || payload.token_use !== 'id' || payload.nonce !== transaction.nonce
        || !validProvider(payload.identities, config.provider) || !payload.exp || record.expiresAt <= now()) throw new Error('Identity rejected')
      const identity = config.operators.get(payload.sub)
      if (!identity) {
        if (!await store.remove(key, claim.revision)) return reject()
        return redirect(hostedPrefix + '/signed-out?reason=unassigned')
      }
      const ready = { ...record, revision: opaque(), value: { ...transaction, phase: 'ready' as const, identity, identityExpiresAt: payload.exp * 1000 } }
      if (!await store.put(key, ready, claim.revision)) return reject()
      return redirect(hostedPrefix + '/auth/complete')
    } catch {
      await store.remove(key, claim.revision)
      return reject(transaction.returnPath)
    }
  }

  async function finish(request: Request, config: HostedConfig) {
    const token = transactionValue(request)
    if (!token) return
    const key = stateKey('login', token)
    const record = await store.read<Transaction>(key)
    const transaction = record?.value
    if (!record || !transaction || transaction.phase !== 'ready' || !transaction.identity || !transaction.identityExpiresAt) return
    const expiresAt = Math.min(transaction.identityExpiresAt, record.expiresAt)
    const current = config.operators.get(transaction.identity.subject)
    if (expiresAt <= now() || transaction.configKey !== configKey(config) || current?.owner !== transaction.identity.owner
      || current.quickUserArn !== transaction.identity.quickUserArn) return
    if (!await store.remove(key, record.revision)) return
    return { identity: current, expiresAt: transaction.identityExpiresAt, returnPath: transaction.returnPath }
  }

  return { start, callback, finish, cancel }
}

export function hostedLogoutUrl(config: HostedConfig) {
  const url = new URL('/logout', config.domain)
  url.search = new URLSearchParams({ client_id: config.clientId, logout_uri: config.origin + hostedPrefix + '/signed-out' }).toString()
  return url.href
}

export function unavailable() {
  return new Response(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
}
