import assert from 'node:assert/strict'
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate, setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { createManagedInvestigationBroker } from '../src/server/managed-investigation.server.ts'
import { quickMcp } from '../src/server/quick-mcp.server.ts'
import { loadWorkspace, operatorWorkspace, readBoundInvestigation, startBoundInvestigation, approvedQuestion } from '../src/server/workspace.server.ts'
import { calls } from './fixtures/managed-supervisor.mjs'
import { events, owner, settings } from './fixtures/managed-context.mjs'

const syntheticAccount = '0'.repeat(12)
const ownerQuickUserArn = `arn:aws:quicksight:us-east-1:${syntheticAccount}:user/default/fixture`
const input = { investigationId: 'staged-investigation', targetRef: 'demo-target', question: approvedQuestion }
const request = { ownerSubject: owner, caseKey: 'controlled-error', input }
const blockedView = { investigationId: input.investigationId, targetRef: input.targetRef, status: 'blocked', evidence: [] }
const issuer = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Fixture1'
const audience = 'https://gateway.example.test/runops'
const clientId = 'fixture-client'
const scope = 'runops/read'
const otherOwner = 'b992cde0-62ce-4478-acf7-40ab0761359e'
const supervisor = fileURLToPath(new URL('./fixtures/managed-supervisor.mjs', import.meta.url))
const context = fileURLToPath(new URL('./fixtures/managed-context.mjs', import.meta.url))

async function privateDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), 'runops-managed-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

function makeOptions(directory) {
  return { directory, ownerQuickUserArn, request, startUntil: Date.now() + 120_000, project: value => value }
}

function activation() {
  return { ownerSubject: owner, caseKey: request.caseKey, investigationId: input.investigationId, targetRef: input.targetRef,
    startsAtMs: Date.now() - 1000, expiresAtMs: Date.now() + 60_000, bindingRef: 'a'.repeat(64) }
}

async function waitFor(check) {
  const until = Date.now() + 3000
  do {
    const value = await check()
    if (value) return value
    await setTimeout(10)
  } while (Date.now() < until)
  assert.fail('The claimed investigation did not reach the expected state.')
}

test('concurrent and replayed starts accept durably, dispatch once, and return an owner-bound result', async t => {
  const directory = await privateDirectory(t)
  const options = makeOptions(directory)
  const grant = activation()
  const dispatched = []
  const completion = Promise.withResolvers()
  const runtime = {
    authorize: async () => grant,
    async run(boundRequest) {
      dispatched.push(boundRequest)
      return completion.promise
    },
  }
  const broker = createManagedInvestigationBroker(options, runtime)
  assert.equal(await broker.read(), undefined)
  const first = await broker.start()
  const acceptancePath = join(directory, 'managed-accepted.json')
  assert.deepEqual(first, { execution: 'accepted' })
  assert.equal((await stat(acceptancePath)).mode & 0o777, 0o600)
  assert.equal(JSON.parse(await readFile(acceptancePath, 'utf8')).question, input.question)
  const replays = await Promise.all(Array.from({ length: 10 }, () => createManagedInvestigationBroker(options, runtime).start()))
  assert.ok(replays.every(reply => ['accepted', 'collecting'].includes(reply.execution)))
  await waitFor(() => dispatched.length)
  assert.deepEqual(dispatched, [request])
  assert.deepEqual(await broker.read(), { execution: 'collecting' })
  assert.equal(await broker.ready(), false)

  const otherRequest = { ...request, ownerSubject: otherOwner }
  const alternate = createManagedInvestigationBroker({ ...options, request: otherRequest }, runtime)
  await assert.rejects(alternate.read(), /out of scope/)
  await assert.rejects(alternate.start(), /out of scope/)
  const wrongTarget = createManagedInvestigationBroker({
    ...options, request: { ...request, input: { ...input, targetRef: 'other-target' } },
  }, runtime)
  await assert.rejects(wrongTarget.read(), /out of scope/)
  const secondCase = { ...request, caseKey: 'another-case', input: { ...input, investigationId: 'another-id' } }
  await assert.rejects(createManagedInvestigationBroker({ ...options, request: secondCase }, runtime).start(), /out of scope/)
  completion.resolve(blockedView)
  const complete = await waitFor(async () => {
    const result = await broker.read()
    return result?.execution === 'completed' && result
  })
  assert.deepEqual(complete.view, blockedView)
  assert.deepEqual(await createManagedInvestigationBroker(options).read(), complete)
  assert.deepEqual(await broker.start(), complete)
  assert.equal(dispatched.length, 1)
})

test('ambiguous failure never runs again after retries or a broker restart', async t => {
  const options = makeOptions(await privateDirectory(t))
  const grant = activation()
  let dispatches = 0
  const runtime = {
    authorize: async () => grant,
    async run() {
      dispatches++
      throw new Error('Unknown result after dispatch.')
    },
  }
  const broker = createManagedInvestigationBroker(options, runtime)
  assert.deepEqual(await broker.start(), { execution: 'accepted' })
  await waitFor(async () => (await broker.read())?.execution === 'uncertain')
  const restarted = createManagedInvestigationBroker(options, runtime)
  assert.deepEqual(await restarted.start(), { execution: 'uncertain' })
  assert.deepEqual(await restarted.read(), { execution: 'uncertain' })
  await setImmediate()
  assert.equal(dispatches, 1)
})

test('an unclaimed acceptance can resume after replay but an interrupted claim remains uncertain', async t => {
  const options = makeOptions(await privateDirectory(t))
  const grant = activation()
  let authorizationReads = 0
  let dispatches = 0
  const completion = Promise.withResolvers()
  const runtime = {
    async authorize() { return ++authorizationReads === 2 ? undefined : grant },
    async run() {
      dispatches++
      return completion.promise
    },
  }
  const broker = createManagedInvestigationBroker(options, runtime)
  assert.deepEqual(await broker.start(), { execution: 'accepted' })
  await waitFor(() => authorizationReads === 2)
  assert.equal(dispatches, 0)
  const restarted = createManagedInvestigationBroker(options, runtime)
  assert.deepEqual(await restarted.start(), { execution: 'accepted' })
  await waitFor(() => dispatches === 1)
  const expired = createManagedInvestigationBroker({ ...options, startUntil: Date.now() - 1 }, runtime)
  assert.deepEqual(await expired.read(), { execution: 'uncertain' })
  assert.deepEqual(await expired.start(), { execution: 'uncertain' })
  assert.equal(dispatches, 1)
  completion.resolve(blockedView)
  await waitFor(async () => (await restarted.read())?.execution === 'completed')
})

test('missing or mismatched activation cannot reserve or dispatch', async t => {
  const directory = await privateDirectory(t)
  const options = makeOptions(directory)
  const run = () => assert.fail('The provider must stay gated.')
  const create = (grant) => createManagedInvestigationBroker(options, { authorize: async () => grant, run })
  for (const invalid of [undefined, { ...activation(), ownerSubject: otherOwner }, { ...activation(), targetRef: 'other' },
    { ...activation(), startsAtMs: Date.now() + 1_000 }, { ...activation(), expiresAtMs: Date.now() + 720_000 }]) {
    assert.equal(await create(invalid).start(), undefined)
  }
  assert.equal(await createManagedInvestigationBroker(options).start(), undefined)
  assert.deepEqual(await readdir(directory), [])
})

async function configure(t, overrides = {}) {
  const directory = await privateDirectory(t)
  const configFile = join(directory, 'workspace.json')
  const writeConfiguration = options => writeFile(configFile, JSON.stringify({
    ownerQuickUserArn, ownerSubject: owner, transportVerified: true, ledgerDirectory: directory,
    oauth: { issuer, audience, clientId, scope, subject: owner, redirectUri: 'https://quick.example.test/callback' },
    case: { key: request.caseKey, ...input, startUntil: new Date(Date.now() + 60_000).toISOString() },
    managed: { supervisor, supervisorConfig: supervisor, context },
    ...options,
  }), { mode: 0o600 })
  const previous = { file: process.env.RUNOPS_WORKSPACE_FILE, account: process.env.RUNOPS_QUICK_ACCOUNT_ID, region: process.env.AWS_REGION }
  process.env.RUNOPS_WORKSPACE_FILE = configFile
  process.env.RUNOPS_QUICK_ACCOUNT_ID = syntheticAccount
  process.env.AWS_REGION = 'us-east-1'
  t.after(() => {
    for (const [key, value] of Object.entries({
      RUNOPS_WORKSPACE_FILE: previous.file, RUNOPS_QUICK_ACCOUNT_ID: previous.account, AWS_REGION: previous.region,
    })) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  await writeConfiguration(overrides)
  return { directory, writeConfiguration }
}

test('Quick MCP verifies its bearer and calls the fresh Supervisor runner through an exact Context lease', async t => {
  const { directory } = await configure(t)
  await writeFile(join(directory, `${input.investigationId}.accepted.json`), '{}', { mode: 0o600 })
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = await exportJWK(publicKey)
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(String(url), issuer + '/.well-known/jwks.json')
    return Response.json({ keys: [{ ...jwk, kid: 'fixture-rsa', alg: 'RS256' }] })
  })
  const token = ({ sub = owner, aud = audience, client = clientId, permissions = scope } = {}) => new SignJWT({
    client_id: client, scope: permissions, token_use: 'access',
  }).setProtectedHeader({ alg: 'RS256', kid: 'fixture-rsa' }).setSubject(sub).setAudience(aud)
    .setIssuer(issuer).setIssuedAt().setExpirationTime('2m').sign(privateKey)
  const tool = (operation, bearer, investigationId = input.investigationId) => quickMcp(new Request('https://gateway.example.test/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: `runops_${operation}_investigation`, arguments: { investigationId } } }),
  }))
  assert.equal((await tool('start')).status, 401)
  for (const claims of [{ sub: otherOwner }, { aud: 'https://wrong.example.test' }, { client: 'wrong-client' }, { permissions: 'runops/write' }]) {
    assert.equal((await tool('start', await token(claims))).status, 401)
  }
  const bearer = await token()
  assert.equal((await (await tool('get', bearer)).json()).error.code, -32000)
  assert.equal((await (await tool('start', bearer, 'wrong-investigation')).json()).error.code, -32602)
  const view = async operation => JSON.parse((await (await tool(operation, bearer)).json()).result.content[0].text)
  assert.equal((await view('start')).execution, 'accepted')
  const result = await waitFor(async () => {
    const current = await view('get')
    return current.execution === 'completed' && current
  })
  assert.equal(result.source, 'managed_bma')
  assert.equal(result.recommendation.explanationOrigin, 'runops_normalized')
  assert.deepEqual(result.evidence.map(row => row.evidenceId), ['observed-health'])
  assert.doesNotMatch(JSON.stringify(result), /private-fixture|targetRef|ownerSubject/)
  assert.deepEqual(calls.splice(0), [{ event: 'open', request }, { event: 'turn', request }])
  assert.deepEqual(events.splice(0).map(item => item.event), ['record', 'bind', 'verify', 'close'])
  assert.equal((await operatorWorkspace(ownerQuickUserArn)).investigation.execution, 'completed')
  assert.equal(await operatorWorkspace(ownerQuickUserArn + '-other'), undefined)
  assert.equal(await readBoundInvestigation(await loadWorkspace(), otherOwner), undefined)
})

test('wrong session Context lease closes and prevents the provider turn', async t => {
  await configure(t)
  settings.alterLease = { privateSessionRef: 'different-session' }
  t.after(() => { settings.alterLease = undefined })
  const config = await loadWorkspace()
  assert.equal((await startBoundInvestigation(config, owner)).execution, 'accepted')
  await waitFor(async () => (await readBoundInvestigation(config, owner))?.execution === 'uncertain')
  assert.deepEqual(calls.splice(0).map(item => item.event), ['open'])
  assert.deepEqual(events.splice(0).map(item => item.event), ['record', 'bind', 'close'])
  assert.equal((await startBoundInvestigation(config, owner)).execution, 'uncertain')
})

test('a grant extended after the worker claim cannot open a Supervisor session', async t => {
  await configure(t)
  let reads = 0
  settings.alterActivation = grant => ++reads < 3 ? grant : { ...grant, expiresAtMs: grant.expiresAtMs + 1000 }
  t.after(() => { settings.alterActivation = undefined })
  const config = await loadWorkspace()
  assert.equal((await startBoundInvestigation(config, owner)).execution, 'accepted')
  await waitFor(async () => (await readBoundInvestigation(config, owner))?.execution === 'uncertain')
  assert.equal(calls.length, 0)
  assert.equal(events.length, 0)
})

test('an unreadable managed outcome cannot be replaced by a retained receipt', async t => {
  const { directory, writeConfiguration } = await configure(t)
  const caseReceiptFile = join(directory, 'retained.json')
  await writeFile(caseReceiptFile, JSON.stringify(request), { mode: 0o600 })
  await writeConfiguration({
    caseReceiptFile, caseReaderModule: fileURLToPath(new URL('./fixtures/retained-case.mjs', import.meta.url)),
  })
  assert.equal((await operatorWorkspace(ownerQuickUserArn)).investigation.source, 'retained_live_bma')
  const config = await loadWorkspace()
  assert.equal((await startBoundInvestigation(config, owner)).execution, 'accepted')
  await waitFor(async () => (await readBoundInvestigation(config, owner))?.execution === 'completed')
  await chmod(join(directory, 'managed-outcome.json'), 0o644)
  const workspace = await operatorWorkspace(ownerQuickUserArn)
  assert.equal(workspace.investigation.source, 'unavailable')
  assert.equal(workspace.investigation.execution, 'uncertain')
  assert.deepEqual(workspace.investigation.view.evidence, [])
  assert.equal(workspace.retainedInvestigation.source, 'retained_live_bma')
  assert.equal(workspace.retainedInvestigation.execution, undefined)
  assert.equal(workspace.stagedPrompt, undefined)
  await assert.rejects(readBoundInvestigation(config, owner))
  assert.deepEqual(calls.splice(0).map(item => item.event), ['open', 'turn'])
  events.splice(0)
})

test('disabled transport or missing managed configuration cannot promote retained evidence into a start', async t => {
  const { writeConfiguration } = await configure(t, { transportVerified: false })
  assert.equal(await startBoundInvestigation(await loadWorkspace(), owner), undefined)
  assert.equal((await operatorWorkspace(ownerQuickUserArn)).stagedPrompt, undefined)
  await writeConfiguration({ managed: undefined, caseReaderModule: supervisor, caseReceiptFile: context })
  assert.equal(await startBoundInvestigation(await loadWorkspace(), owner), undefined)
  assert.equal(await readBoundInvestigation(await loadWorkspace(), owner), undefined)
  assert.equal(calls.length, 0)
})
