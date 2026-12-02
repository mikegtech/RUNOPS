import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { GenerateEmbedUrlForRegisteredUserCommand, QuickSightClient } from '@aws-sdk/client-quicksight'
import { isScenario, type InvestigationReservation, type QuickEmbed, type SessionView } from '../experience'

import { operatorWorkspace } from './workspace.server'

const sessionCookie = 'runops_operator'
const sessionSeconds = 30 * 60
const previewOrigin = 'http://localhost:3000'

interface Operator {
  owner: string
  preview: boolean
  learningScope: string
  quickUserArn?: string
  expiresAt: number
}

const sessions = new Map<string, Operator>()
const reservations = new Map<string, InvestigationReservation[]>()

function reply(body: unknown, status = 200, cookie?: string) {
  const headers = new Headers({ 'Cache-Control': 'private, no-store' })
  if (cookie !== undefined) headers.set('Set-Cookie', cookie)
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
  return `${sessionCookie}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`
}

function forgetSession(token: string, operator: Operator) {
  sessions.delete(token)
  if (operator.preview) reservations.delete(operator.owner)
}

function currentSession(request: Request) {
  const cookie = request.headers.get('cookie') ?? ''
  const token = cookie.match(/(?:^|;\s*)runops_operator=([a-f0-9]{64})(?=;|$)/)?.[1]
  if (!token) return
  const operator = sessions.get(token)
  if (!operator) return
  if (operator.expiresAt <= Date.now()) {
    forgetSession(token, operator)
    return
  }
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
  if (!operator) return { signedIn: false, preview: previewEnabled(allowedOrigin()) }
  return {
    signedIn: true,
    preview: operator.preview,
    learningScope: operator.learningScope,
    investigations: operator.preview ? reservations.get(operator.owner) ?? [] : [],
    workspace: !operator.preview && request ? await operatorWorkspace(operator.owner, new URL(request.url).origin) : undefined,
  }
}

type EmbedResult = QuickEmbed | { code: string }

async function getQuickEmbed(quickUserArn: string, origin: URL): Promise<EmbedResult> {
  const account = process.env.RUNOPS_QUICK_ACCOUNT_ID
  const profile = process.env.RUNOPS_AWS_PROFILE
  if (!account || !process.env.RUNOPS_QUICK_ALLOWED_ORIGIN) return { code: 'QUICK_NOT_CONFIGURED' }

  const quick = new QuickSightClient({
    region: process.env.AWS_REGION ?? 'us-east-1',
    maxAttempts: 1,
    ...(profile ? { profile } : {}),
  })

  try {
    const response = await quick.send(new GenerateEmbedUrlForRegisteredUserCommand({
      AwsAccountId: account,
      UserArn: quickUserArn,
      ExperienceConfiguration: { QuickChat: {} },
      SessionLifetimeInMinutes: 15,
      AllowedDomains: [origin.origin],
    }))

    if (response.EmbedUrl) {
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
  const current = currentSession(request)
  const view = await sessionView(current?.operator, request)
  return reply(current && !currentSession(request) ? await sessionView() : view)
}

export async function updateExperience(request: Request) {
  const origin = allowedOrigin()
  if (!origin || request.headers.get('origin') !== origin.origin) {
    return reply({ error: 'This browser origin is not authorized.' }, 403)
  }

  const input = await request.json().catch(() => null)
  const current = currentSession(request)
  if (input?.action === 'sign-in') {
    const identity = signIn(input.accessCode, input.preview === true, origin)
    if (!identity) return reply({ error: 'Operator sign-in is unavailable or the code was rejected.' }, 401)
    if (current) forgetSession(current.token, current.operator)

    for (const [token, operator] of sessions) {
      if (operator.expiresAt <= Date.now()) forgetSession(token, operator)
    }
    const operator = { ...identity, learningScope: randomUUID(), expiresAt: Date.now() + sessionSeconds * 1000 }
    const token = randomBytes(32).toString('hex')
    sessions.set(token, operator)
    return reply(await sessionView(operator, request), 200, cookieValue(token, sessionSeconds, origin))
  }

  if (!current) return reply({ error: 'Sign in to continue.' }, 401)
  const { token, operator } = current
  switch (input?.action) {
    case 'check-scope':
      return reply({ matches: operator.quickUserArn !== undefined && input.learningScope === operator.learningScope })
    case 'sign-out':
      forgetSession(token, operator)
      return reply(await sessionView(), 200, cookieValue('', 0, origin))
    case 'embed': {
      if (input.learningScope !== undefined && input.learningScope !== operator.learningScope) return reply({ error: 'Operator session changed.' }, 409)
      if (!operator.quickUserArn) return reply({ error: 'The local preview uses synthetic data only.' }, 409)
      const embed = await getQuickEmbed(operator.quickUserArn, origin)
      if (!currentSession(request)) return reply({ error: 'Sign in to continue.' }, 401)
      if ('code' in embed) {
        return reply({ error: 'Quick Chat could not start. Check the approved Quick configuration.', code: embed.code }, 503)
      }
      return reply({ ...embed, learningScope: operator.learningScope })
    }
    case 'prompt': {
      if (input.learningScope !== undefined && input.learningScope !== operator.learningScope) return reply({ error: 'Operator session changed.' }, 409)
      if (operator.preview) return reply({ error: 'The local preview stays in RUNOPS.' }, 409)
      const workspace = await operatorWorkspace(operator.owner, new URL(request.url).origin)
      if (!currentSession(request)) return reply({ error: 'Sign in to continue.' }, 401)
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
