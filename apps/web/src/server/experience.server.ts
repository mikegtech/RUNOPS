import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { GenerateEmbedUrlForRegisteredUserCommand, QuickSightClient } from '@aws-sdk/client-quicksight'
import { isScenario, type InvestigationReservation, type QuickEmbed, type SessionView } from '../experience'
import { approvedHost, authorizedReturnPath, hostedConfig, hostedLogoutUrl, hostMatches, quickFrameOrigin, quickUserInAccount, transactionCookieValue, unavailable } from './hosted-auth.server'
import { hostedRuntime } from './hosted-runtime.server'
import { stateKey } from './hosted-state.server'
import { currentAssignments, guidedQuestion, investigationReference, isCurrentAssignment, issueShowcaseTicket, readShowcaseCase, showcaseReadConfig } from './showcase-case.server'
import { hostedShowcaseRecords } from './showcase-receipt.server'
import { isInvestigationQuestion } from '../investigation-questions'
import type { WorkspaceView } from '../workspace'
import { scopedRoleCredentials } from './scoped-role.server'
import { operatorWorkspace } from './workspace.server'

const sessionCookie = 'runops_operator'
const hostedSessionCookie = '__Host-runops_workspace'
const sessionSeconds = 30 * 60
const previewOrigin = 'http://localhost:3000'

interface Operator {
  owner: string
  displayName?: string
  preview: boolean
  learningScope: string
  quickUserArn?: string
  hosted?: { issuer: string; subject: string }
  expiresAt: number
}

const sessions = new Map<string, Operator>()
const reservations = new Map<string, InvestigationReservation[]>()

function reply(body: unknown, status = 200, ...cookies: string[]) {
  const headers = new Headers({ 'Cache-Control': 'private, no-store' })
  for (const cookie of cookies) headers.append('Set-Cookie', cookie)
  return Response.json(body, { status, headers })
}

function allowedOrigin() {
  try {
    const origin = new URL(process.env.RUNOPS_QUICK_ALLOWED_ORIGIN ?? previewOrigin)
    if (origin.origin !== (process.env.RUNOPS_QUICK_ALLOWED_ORIGIN ?? previewOrigin)) return null
    if (origin.protocol === 'https:' || (origin.protocol === 'http:' && origin.hostname === 'localhost')) {
      return origin
    }
  } catch {
    // Malformed configuration is treated as unavailable.
  }
  return null
}

function cookieValue(value: string, maxAge: number, origin: URL) {
  const secure = origin.protocol === 'https:' ? '; Secure' : ''
  const name = secure ? hostedSessionCookie : sessionCookie
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`
}

function forgetSession(token: string, operator: Operator) {
  sessions.delete(token)
  if (operator.preview) reservations.delete(operator.owner)
}

function sessionToken(request: Request, name: string) {
  const matching = request.headers.get('cookie')?.split(';').map(part => part.trim()).filter(part => part.startsWith(name + '='))
  const token = matching?.length === 1 ? matching[0]!.slice(name.length + 1) : undefined
  return token && /^[a-f0-9]{64}$/.test(token) ? token : undefined
}

async function currentSession(request: Request) {
  const url = new URL(request.url)
  const token = sessionToken(request, url.protocol === 'https:' ? hostedSessionCookie : sessionCookie)
  if (!token) return
  if (url.protocol === 'https:') {
    const config = hostedConfig()
    const store = hostedRuntime()?.store
    if (!config || !store || !approvedHost(url, config)) return
    const key = stateKey('session', token)
    const saved = await store.read<Operator>(key)
    const operator = saved?.value
    if (!operator || operator.preview || operator.expiresAt <= Date.now()) return
    const identity = operator.hosted && config?.operators.get(operator.hosted.subject)
    if (!identity || identity.issuer !== operator.hosted?.issuer
      || identity.owner !== operator.owner || identity.quickUserArn !== operator.quickUserArn) {
      await store.remove(key, saved.revision)
      return
    }
    return { token, operator: { ...operator, displayName: identity.displayName }, lease: { key, revision: saved.revision, expiresAt: saved.expiresAt } }
  }
  const operator = sessions.get(token)
  if (!operator || operator.hosted) return
  if (operator.expiresAt <= Date.now()) {
    forgetSession(token, operator)
    return
  }
  return { token, operator }
}

function createSession(identity: Omit<Operator, 'learningScope' | 'expiresAt'>, maxAge = sessionSeconds) {
  for (const [token, operator] of sessions) if (operator.expiresAt <= Date.now()) forgetSession(token, operator)
  const operator = { ...identity, learningScope: randomUUID(), expiresAt: Date.now() + maxAge * 1000 }
  const token = randomBytes(32).toString('hex')
  sessions.set(token, operator)
  return { token, operator }
}

function previewEnabled(origin: URL | null) {
  return process.env.RUNOPS_LOCAL_PREVIEW === '1' && origin?.hostname === 'localhost'
}

function signIn(accessCode: unknown, isPreview: boolean, origin: URL) {
  if (isPreview) {
    if (!previewEnabled(origin)) return
    return { owner: randomUUID(), preview: true }
  }

  if (typeof accessCode !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(accessCode)) return
  const digest = createHash('sha256').update(accessCode).digest('hex')

  try {
    const operators: unknown = JSON.parse(process.env.RUNOPS_QUICK_OPERATORS ?? '{}')
    if (!operators || typeof operators !== 'object' || !Object.hasOwn(operators, digest)) return
    const arn = (operators as Record<string, unknown>)[digest]
    const account = process.env.RUNOPS_QUICK_ACCOUNT_ID
    const region = process.env.AWS_REGION ?? 'us-east-1'
    if (!account || !/^[0-9]{12}$/.test(account) || typeof arn !== 'string') return
    if (!arn.startsWith(`arn:aws:quicksight:${region}:${account}:user/`)) return
    return { owner: arn, preview: false, quickUserArn: arn }
  } catch {
    return
  }
}

async function sessionView(operator?: Operator, request?: Request): Promise<SessionView> {
  if (!operator) {
    const config = hostedConfig()
    return { signedIn: false, preview: previewEnabled(allowedOrigin()),
      ...(config && hostedRuntime() && request && hostMatches(request, config, '/api/experience') ? { hostedSignIn: true } : {}) }
  }
  return {
    signedIn: true,
    preview: operator.preview,
    displayName: operator.displayName,
    learningScope: operator.learningScope,
    investigations: operator.preview ? reservations.get(operator.owner) ?? [] : [],
    ...(operator.hosted ? { hosted: true as const, quickAvailable: hostedQuickEnabled(), workspace: await assignedHostedWorkspace(operator, request) }
      : !operator.preview && request ? { workspace: await operatorWorkspace(operator.owner, new URL(request.url).origin) } : {}),
  }
}

async function hostedCaseAccess(operator: Operator) {
  const web = hostedConfig()
  const config = showcaseReadConfig()
  const records = hostedShowcaseRecords()
  if (!web || !config || !records || !operator.hosted || !operator.quickUserArn || operator.preview
    || web.clientId !== config.webClientId || operator.hosted.issuer !== config.connector.issuer) return
  return { records, config, assignments: await currentAssignments(records, operator.hosted.issuer, operator.hosted.subject) }
}

async function assignedHostedWorkspace(operator: Operator, request?: Request): Promise<WorkspaceView | undefined> {
  try {
    const cases = await hostedCaseAccess(operator)
    if (!cases) return
    const selected = request ? new URL(request.url).searchParams.get('investigationId') : undefined
    const assignment = cases.assignments.find(item => item.investigationId === selected)
    const retained = assignment && await readShowcaseCase(cases.records, assignment)
    const assignments = retained && operator.hosted
      ? await currentAssignments(cases.records, operator.hosted.issuer, operator.hosted.subject) : cases.assignments
    const investigation = assignment && retained && isCurrentAssignment(assignments, assignment) ? retained : undefined
    return { fleet: [], assignedInvestigationIds: assignments.map(item => item.investigationId), investigation,
      guidedRead: investigation && hostedQuickEnabled() && process.env.RUNOPS_QUICK_FIXED_AGENT_ID === cases.config.fixedAgentId ? true : undefined }
  } catch {
    return
  }
}

function hostedEmbedRole() {
  const account = process.env.RUNOPS_QUICK_ACCOUNT_ID
  const role = process.env.RUNOPS_QUICK_EMBED_ROLE_ARN
  const fixedAgent = process.env.RUNOPS_QUICK_FIXED_AGENT_ID
  if (process.env.RUNOPS_HOSTED_QUICK_EMBED === '1' && quickFrameOrigin() && account && /^[0-9]{12}$/.test(account) && fixedAgent
    && /^[A-Za-z0-9_-]{1,128}$/.test(fixedAgent) && role?.startsWith(`arn:aws:iam::${account}:role/`)
    && /^[\/\w+=,.@-]{1,512}$/.test(role.split(':role/')[1] ?? '')) return role
}

const hostedQuickEnabled = () => Boolean(hostedEmbedRole())

type EmbedResult = QuickEmbed | { code: string }

async function getQuickEmbed(quickUserArn: string, origin: URL, role?: string): Promise<EmbedResult> {
  const account = process.env.RUNOPS_QUICK_ACCOUNT_ID
  const profile = process.env.RUNOPS_AWS_PROFILE
  if (!account || !process.env.RUNOPS_QUICK_ALLOWED_ORIGIN) return { code: 'QUICK_NOT_CONFIGURED' }

  const region = process.env.AWS_REGION ?? 'us-east-1'
  const quick = new QuickSightClient({
    region,
    maxAttempts: 1,
    ...(role ? { credentials: () => scopedRoleCredentials(role, region, 'runops-quick-embed') } : profile ? { profile } : {}),
  })

  try {
    const response = await quick.send(new GenerateEmbedUrlForRegisteredUserCommand({
      AwsAccountId: account,
      UserArn: quickUserArn,
      ExperienceConfiguration: { QuickChat: {} },
      SessionLifetimeInMinutes: 15,
      AllowedDomains: [origin.origin],
    }), { abortSignal: AbortSignal.timeout(8000) })

    if (response.EmbedUrl) {
      if (role && new URL(response.EmbedUrl).origin !== quickFrameOrigin()) return { code: 'QUICK_ORIGIN_REJECTED' }
      return {
        url: response.EmbedUrl,
        fixedAgentId: process.env.RUNOPS_QUICK_FIXED_AGENT_ID || undefined,
      }
    }
  } catch (error) {
    // Never return AWS exception details, which may include private identifiers.
    if (error instanceof Error) {
      if (error.name === 'AccessDeniedException') return { code: 'QUICK_ACCESS_DENIED' }
      if (error.name === 'DomainNotWhitelistedException') return { code: 'QUICK_ORIGIN_REJECTED' }
      if (error.name === 'InvalidParameterValueException') return { code: 'QUICK_INVALID_REQUEST' }
    }
  } finally {
    quick.destroy()
  }
  return { code: 'QUICK_UNAVAILABLE' }
}

export async function readExperience(request: Request) {
  const origin = allowedOrigin()
  const config = origin?.protocol === 'https:' ? hostedConfig() : undefined
  if (!origin || (origin.protocol === 'https:' && (!config || !hostMatches(request, config, '/api/experience')))) return unavailable()
  const current = await currentSession(request)
  const view = await sessionView(current?.operator, request)
  const mustRecheck = current && (!current.operator.hosted || (view.signedIn && view.workspace !== undefined))
  return reply(mustRecheck && !await currentSession(request) ? await sessionView(undefined, request) : view)
}

export async function finishHostedCallback(request: Request) {
  const config = hostedConfig()
  const runtime = hostedRuntime()
  return config && runtime && !await currentSession(request) ? runtime.login.callback(request, config) : unavailable()
}

export async function updateExperience(request: Request) {
  const origin = allowedOrigin()
  const hosted = origin?.protocol === 'https:' ? hostedConfig() : undefined
  if (!origin || request.headers.get('origin') !== origin.origin
    || (origin.protocol === 'https:' && (!hosted || !hostMatches(request, hosted, '/api/experience')))) {
    return reply({ error: 'This browser origin is not authorized.' }, 403)
  }

  const input = await request.json().catch(() => null)
  if (input?.action === 'sign-out' && hosted) {
    const runtime = hostedRuntime()
    if (!runtime) return unavailable()
    const token = sessionToken(request, hostedSessionCookie)
    if (token) await runtime.store.remove(stateKey('session', token))
    await runtime.login.cancel(request)
    return reply({ ...await sessionView(undefined, request), logoutUrl: hostedLogoutUrl(hosted) }, 200,
      cookieValue('', 0, origin), transactionCookieValue())
  }
  const current = await currentSession(request)
  if (input?.action === 'begin-hosted-sign-in') {
    const runtime = hostedRuntime()
    return hosted && runtime && !current ? runtime.login.start(request, hosted, input.returnPath) : unavailable()
  }
  if (input?.action === 'finish-hosted-sign-in') {
    const config = hostedConfig()
    const runtime = hostedRuntime()
    if (!config || !runtime || !hostMatches(request, config, '/api/experience') || current) return unavailable()
    const result = await runtime.login.finish(request, config)
    const maxAge = result ? Math.min(sessionSeconds, Math.floor((result.expiresAt - Date.now()) / 1000)) : 0
    if (!result || maxAge < 1) return reply({ error: 'Operator sign-in was unavailable.' }, 401, transactionCookieValue())
    const { owner, quickUserArn, issuer, subject, displayName } = result.identity
    const token = randomBytes(32).toString('hex')
    const operator = { owner, quickUserArn, displayName, hosted: { issuer, subject }, learningScope: randomUUID(), preview: false, expiresAt: Date.now() + maxAge * 1000 }
    const view = await sessionView(operator, request)
    const returnPath = authorizedReturnPath(result.returnPath, view.signedIn ? view.workspace?.assignedInvestigationIds : undefined)
    if (!await runtime.store.put(stateKey('session', token), { revision: randomUUID(), expiresAt: operator.expiresAt, value: operator })) return unavailable()
    return reply({ ...view, returnPath }, 200, cookieValue(token, maxAge, origin), transactionCookieValue())
  }
  if (input?.action === 'sign-in') {
    if (origin.protocol !== 'http:' || origin.hostname !== 'localhost' || new URL(request.url).origin !== origin.origin
      || import.meta.env.BASE_URL === '/workspace/') return unavailable()
    const identity = signIn(input.accessCode, input.preview === true, origin)
    if (!identity) return reply({ error: 'Operator sign-in is unavailable or the code was rejected.' }, 401)
    if (current) forgetSession(current.token, current.operator)

    const { token, operator } = createSession(identity)
    return reply(await sessionView(operator, request), 200, cookieValue(token, sessionSeconds, origin))
  }

  if (!current) return reply({ error: 'Sign in to continue.' }, 401)
  const { token, operator } = current
  switch (input?.action) {
    case 'check-scope':
      return reply({ matches: operator.quickUserArn !== undefined && input.learningScope === operator.learningScope
        && (!operator.hosted || hostedQuickEnabled()) })
    case 'sign-out': {
      forgetSession(token, operator)
      return reply(await sessionView(undefined, request), 200, cookieValue('', 0, origin))
    }
    case 'embed': {
      if ((operator.hosted || input.learningScope !== undefined) && input.learningScope !== operator.learningScope) return reply({ error: 'Operator session changed.' }, 409)
      if (!operator.quickUserArn) return reply({ error: 'The local preview uses synthetic data only.' }, 409)
      const role = operator.hosted ? hostedEmbedRole() : undefined
      if (operator.hosted) {
        const cases = role && quickUserInAccount(operator.quickUserArn) && await hostedCaseAccess(operator)
        if (!cases || process.env.RUNOPS_QUICK_FIXED_AGENT_ID !== cases.config.fixedAgentId
          || !cases.assignments.some(item => item.investigationId === input.investigationId)) {
          return reply({ error: 'Quick Chat is unavailable for this investigation.' }, 409)
        }
      }
      const embed = await getQuickEmbed(operator.quickUserArn, origin, role)
      if (!await currentSession(request)) return reply({ error: 'Sign in to continue.' }, 401)
      if ('code' in embed) {
        return reply({ error: 'Quick Chat could not start. Check the approved Quick configuration.', code: embed.code }, 503)
      }
      return reply({ ...embed, learningScope: operator.learningScope })
    }
    case 'prompt': {
      if (operator.hosted) {
        if (input.learningScope !== operator.learningScope) return reply({ error: 'Operator session changed.' }, 409)
        if (!investigationReference(input.investigationId) || !isInvestigationQuestion(input.questionId)) {
          return reply({ error: 'Choose an investigation and a guided question.' }, 400)
        }
        const cases = hostedQuickEnabled() && await hostedCaseAccess(operator)
        const assignment = cases && cases.assignments.find(item => item.investigationId === input.investigationId)
        const store = hostedRuntime()?.store
        if (!assignment || !cases || process.env.RUNOPS_QUICK_FIXED_AGENT_ID !== cases.config.fixedAgentId || !store || !current.lease) {
          return reply({ error: 'Hosted case access is unavailable.' }, 409)
        }
        if (!await currentSession(request)) return reply({ error: 'Sign in to continue.' }, 401)
        const readTicket = await issueShowcaseTicket(store, operator.hosted.issuer, operator.hosted.subject, assignment, current.lease)
        if (!readTicket || !await currentSession(request)) return reply({ error: 'Hosted case access is unavailable.' }, 409)
        return reply({ investigationId: assignment.investigationId, questionId: input.questionId, question: guidedQuestion(input.questionId),
          readTicket, learningScope: operator.learningScope })
      }
      if (input.learningScope !== undefined && input.learningScope !== operator.learningScope) return reply({ error: 'Operator session changed.' }, 409)
      if (operator.preview) return reply({ error: 'The local preview stays in RUNOPS.' }, 409)
      const workspace = await operatorWorkspace(operator.owner, new URL(request.url).origin)
      if (!await currentSession(request)) return reply({ error: 'Sign in to continue.' }, 401)
      if (!workspace?.stagedPrompt) return reply({ error: 'No authorized case is staged.' }, 409)
      return reply({ ...workspace.stagedPrompt, learningScope: operator.learningScope })
    }
    case 'reserve': {
      if (!operator.preview) return reply({ error: 'Use the server-staged RUNOPS case.' }, 409)
      if (!isScenario(input.scenario)) return reply({ error: 'Choose a synthetic investigation prompt.' }, 400)
      const investigation = {
        investigationId: randomUUID(),
        scenario: input.scenario,
        createdAt: new Date().toISOString(),
      }
      const records = reservations.get(operator.owner) ?? []
      reservations.set(operator.owner, [investigation, ...records].slice(0, 50))
      return reply(investigation, 201)
    }
    default:
      return reply({ error: 'Unknown experience action.' }, 400)
  }
}
