import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { createShowcaseReadInterceptor, createShowcaseReadTarget, quickProofHeader, showcaseReadGatewayTool } from '../src/server/quick-gateway.server.ts'
import { assignmentPrincipalKey, consumeShowcaseRead, currentAssignments, guidedQuestion, issueShowcaseTicket,
  readShowcaseCase, showcaseReadConfig } from '../src/server/showcase-case.server.ts'
import { currentSessionLease, dynamoHostedState } from '../src/server/hosted-runtime.server.ts'
import { dynamoShowcaseRecords } from '../src/server/showcase-receipt.server.ts'
import { approvedQuestion, scopedProjection } from '../src/server/workspace.server.ts'
import { quickInvestigationResult } from '../src/server/quick-mcp.server.ts'
import { stateKey } from '../src/server/hosted-state.server.ts'

const issuer = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_ReadFixture'
const subject = '74189803-5b6a-4cc1-9636-2638eaef167e'
const other = '56649235-a694-48d6-9ed3-94cad1e3beb7'
const connector = { issuer, clientId: 'connector-fixture', audience: 'https://connector.example.test/mcp',
  redirectUri: 'https://quick.example.test/approved-callback', scope: 'runops-investigations/invoke' }
const gatewayId = 'fixture-showcase-gateway'
const caseA = 'investigation-a'
const caseB = 'investigation-b'
const oldTime = '2026-01-01T00:00:00.000Z'
const secondTime = '2026-01-03T00:00:00.000Z'
const evidenceBTime = '2026-01-02T21:19:43.667Z'
const targetRef = 'fixture-target'
const retainedOwnerSubject = 'original-owner-fixture'
const privateKey = 'retained-fixture'
const unavailable = { error: 'The investigation is unavailable.' }

function envelope(investigationId, observedAt, evidence) {
  return { ownerSubject: retainedOwnerSubject, caseKey: privateKey, input: { investigationId, targetRef,
    question: investigationId === caseA ? approvedQuestion : 'What was observed in the second investigation?' },
    proof: { independentlyVerified: true, observedAt, view: { investigationId, targetRef, status: 'blocked', evidence } } }
}

function caseRow(receipt, overrides = {}) {
  const receiptJson = JSON.stringify(receipt)
  return { receiptJson, recordJson: JSON.stringify({ investigationId: receipt.input.investigationId, caseKey: privateKey, targetRef,
    retainedOwnerSubject, receiptSha256: createHash('sha256').update(receiptJson).digest('hex'), ...overrides }) }
}

function recordingDatabase() {
  const data = new Map()
  return {
    data,
    async put(key, value) {
      if (data.has(key)) return false
      data.set(key, value)
      return true
    },
    async read(key) { return data.get(key) },
    async remove(key, revision, activeAt) {
      const saved = data.get(key)
      if (saved?.revision !== revision || (activeAt !== undefined && saved.expiresAt <= activeAt)) return false
      return data.delete(key)
    },
  }
}

function recordsFixture() {
  const grantRows = new Map()
  const cases = new Map([
    [caseA, caseRow(envelope(caseA, oldTime, [{ evidenceId: 'registry-a', source: 'registry', observedAt: oldTime, summary: 'Recorded fixture A.' }]))],
    [caseB, caseRow(envelope(caseB, secondTime, [{ evidenceId: 'knowledge-b', source: 'knowledge',
      observedAt: evidenceBTime, summary: 'Recorded fixture B.' }]))],
  ])
  const readCases = []
  const changes = {}
  const update = () => grantRows.set(assignmentPrincipalKey(issuer, subject), JSON.stringify(changes))
  return {
    cases, readCases,
    records: {
      async assignments(key) { return grantRows.get(key) },
      async investigation(id) { readCases.push(id); return cases.get(id) },
    },
    assign(id) {
      changes[id] = { grantId: randomUUID(), approvedAt: new Date(Date.now() - 1000).toISOString(), expiresAt: new Date(Date.now() + 900_000).toISOString() }
      update()
    },
    revoke(id) { delete changes[id]; update() },
  }
}

test('deployment connector config pins issuer and clients, with no operator or investigation pin', () => {
  const full = { connector, webClientId: 'web-fixture', fixedAgentId: 'fixture-agent', gatewayId }
  const env = { RUNOPS_SHOWCASE_READ_ENABLED: '1', RUNOPS_SHOWCASE_READ_CONFIG: JSON.stringify(full) }
  assert.deepEqual(showcaseReadConfig(env), full)
  assert.equal(showcaseReadConfig({ ...env, RUNOPS_SHOWCASE_READ_ENABLED: '0' }), undefined)
  assert.equal(showcaseReadConfig({ ...env, RUNOPS_SHOWCASE_READ_CONFIG: JSON.stringify({ ...full, webClientId: connector.clientId }) }), undefined)
})

test('a shared partition uses consistent exact-item reads and never queries or scans', async () => {
  const calls = []
  const row = caseRow(envelope(caseB, secondTime, []))
  const client = { async send(command) {
    calls.push(command.input)
    return { Item: { assignmentsJson: { S: '{}' }, recordJson: { S: row.recordJson }, receiptJson: { S: row.receiptJson } } }
  } }
  const records = dynamoShowcaseRecords(client, 'fixture-table', 'private-partition')
  const key = assignmentPrincipalKey(issuer, subject)
  assert.equal(await records.assignments(key), '{}')
  assert.deepEqual(await records.investigation(caseB), row)
  assert.deepEqual(calls.map(call => [call.Key, call.ProjectionExpression, call.ConsistentRead]), [
    [{ caseKey: { S: 'private-partition' }, recordKey: { S: 'operator#' + key } }, 'assignmentsJson', true],
    [{ caseKey: { S: 'private-partition' }, recordKey: { S: 'investigation#' + caseB } }, 'recordJson, receiptJson', true],
  ])
  const now = Date.now()
  const lease = { key: stateKey('session', 'fixture-session'), revision: 'fixture-revision', expiresAt: now + 5000 }
  assert.equal(await currentSessionLease({ async send(command) {
    assert.deepEqual(command.input, { TableName: 'fixture-sessions', Key: { stateKey: { S: lease.key } },
      ProjectionExpression: 'revision, expiresAt', ConsistentRead: true })
    return { Item: { revision: { S: lease.revision }, expiresAt: { N: String(Math.floor(lease.expiresAt / 1000)) } } }
  } }, 'fixture-sessions', lease), true)
  const state = dynamoHostedState({ async send(command) {
    assert.equal(command.input.ConditionExpression, 'revision = :old AND expiresAt > :now')
    assert.equal(command.input.ExpressionAttributeValues[':now'].N, String(Math.floor(now / 1000)))
  } }, 'fixture-sessions')
  assert.equal(await state.remove(stateKey('showcase-read', 'fixture-ticket'), 'fixture-revision', now), true)
})

test('tampered, unverified and wrong-owner receipts fail closed, while both Quick paths normalize blocked advice', async () => {
  const { records, cases, assign } = recordsFixture()
  assign(caseB)
  const [assignment] = await currentAssignments(records, issuer, subject)
  const receipt = envelope(caseB, secondTime, [])
  cases.set(caseB, caseRow(receipt))
  const result = await readShowcaseCase(records, assignment)
  assert.equal(result.observedAt, secondTime)
  assert.equal(result.view.targetRef, undefined)
  assert.equal(result.view.recommendation.disposition, 'ask_for_evidence')
  const { targetRef: omitted, ...legacyView } = scopedProjection(receipt.proof.view, receipt.input)
  assert.equal(omitted, targetRef)
  assert.deepEqual(quickInvestigationResult({ ...result, view: legacyView }), quickInvestigationResult(result))
  for (const candidate of [
    { ...caseRow(receipt), receiptJson: JSON.stringify({ ...receipt, changed: true }) },
    caseRow(receipt, { retainedOwnerSubject: 'wrong-prior-owner' }),
    caseRow({ ...receipt, proof: { ...receipt.proof, independentlyVerified: false } }),
    caseRow({ ...receipt, proof: { ...receipt.proof, observedAt: '2099-01-01T00:00:00Z' } }),
  ]) {
    cases.set(caseB, candidate)
    assert.equal(await readShowcaseCase(records, assignment), undefined)
  }
})

test('one connector and reader serve A and a late assignment B, deny revocation and stale sessions, and correlate receipts', async t => {
  const fixture = recordsFixture()
  const { records, readCases, assign, revoke } = fixture
  const state = recordingDatabase()
  const lease = { key: stateKey('session', 'fixture-session'), revision: 'session-a', expiresAt: Date.now() + 30 * 60_000 }
  const liveSessions = new Map([[lease.key, { ...lease }]])
  async function sessionIsCurrent(candidate) {
    const current = liveSessions.get(candidate.key)
    return current?.revision === candidate.revision && current.expiresAt > Date.now()
  }

  const accessKey = await generateKeyPair('RS256')
  const jwk = { ...await exportJWK(accessKey.publicKey), kid: 'fixture', alg: 'RS256', use: 'sig' }
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(String(url), issuer + '/.well-known/jwks.json')
    return Response.json({ keys: [jwk] })
  })
  const token = async (extra = {}) => new SignJWT({ iss: issuer, sub: subject, aud: connector.audience,
    token_use: 'access', client_id: connector.clientId, scope: connector.scope, ...extra })
    .setProtectedHeader({ alg: 'RS256', kid: jwk.kid }).setIssuedAt().setExpirationTime('2m').sign(accessKey.privateKey)
  const access = await token()
  const otherAccess = await token({ sub: other })
  const key = generateKeyPairSync('ed25519')
  const events = []
  const audit = event => events.push(event)
  const scope = { gatewayResource: connector.audience, gatewayId }
  const interceptor = createShowcaseReadInterceptor(connector, key.privateKey, audit)
  const lookup = (caller, id, ticket) => consumeShowcaseRead(state, records, sessionIsCurrent, issuer, caller, id, ticket)
  const target = createShowcaseReadTarget(scope, key.publicKey, audit, lookup)

  const call = (bearer, args, name = showcaseReadGatewayTool) => interceptor({ interceptorInputVersion: '1.0', mcp: { gatewayRequest: {
    headers: { Authorization: `Bearer ${bearer}` }, body: { id: 1, jsonrpc: '2.0', method: 'tools/call', params: { name, arguments: args } },
  } } })
  const context = (result, id = gatewayId) => ({ clientContext: { custom: { bedrockAgentCoreMessageVersion: '1.0',
    bedrockAgentCoreGatewayId: id, bedrockAgentCoreToolName: showcaseReadGatewayTool,
    bedrockAgentCorePropagatedHeaders: result.mcp.transformedGatewayRequest.headers } } })
  async function stage(id, session = lease) {
    const assignment = (await currentAssignments(records, issuer, subject)).find(row => row.investigationId === id)
    if (assignment) return { investigationId: id, readTicket: await issueShowcaseTicket(state, issuer, subject, assignment, session) }
  }
  async function read(args, bearer = access) {
    const proof = await call(bearer, args)
    assert.deepEqual(Object.keys(proof.mcp.transformedGatewayRequest.headers), [quickProofHeader])
    return target(args, context(proof))
  }

  assign(caseA)
  assert.deepEqual((await currentAssignments(records, issuer, subject)).map(item => item.investigationId), [caseA])
  assert.equal(await stage(caseB), undefined)
  const argsA = await stage(caseA)
  for (const claims of [{ sub: undefined }, { client_id: 'web-fixture' }, { aud: undefined }, { aud: 'https://other.example.test/mcp' },
    { scope: 'other/read' }, { token_use: 'id' }]) {
    assert.equal((await call(await token(claims), argsA)).mcp.transformedGatewayResponse.statusCode, 403)
  }
  assert.equal((await call(access, { investigationId: caseA })).mcp.transformedGatewayResponse.statusCode, 403)
  assert.equal((await call(access, argsA, 'runops_start_investigation')).mcp.transformedGatewayResponse.statusCode, 403)
  const proofA = await call(access, argsA)
  assert.deepEqual(await target(argsA, {}), unavailable)
  assert.deepEqual(await target(argsA, context(proofA, 'wrong-gateway')), unavailable)
  assert.deepEqual(await target({ ...argsA, investigationId: caseB }, context(proofA)), unavailable)
  assert.deepEqual(await read({ ...argsA, investigationId: caseB }), unavailable)
  assert.deepEqual(await read(argsA, otherAccess), unavailable)
  assert.deepEqual(readCases, [])
  const successes = (await Promise.all([read(argsA), read(argsA)])).filter(result => result.readReceipt)
  assert.equal(successes.length, 1)
  const [first] = successes
  assert.equal(first.observedAt, oldTime)
  assert.equal(first.evidence[0].observedAt, oldTime)

  assign(caseB)
  assert.deepEqual((await currentAssignments(records, issuer, subject)).map(item => item.investigationId), [caseA, caseB])
  assert.deepEqual(await currentAssignments(records, issuer, other), [])
  assert.match(guidedQuestion('happened'), /^What happened\?/)
  assert.match(guidedQuestion('missing'), /^What evidence is missing\?/)
  assert.deepEqual(await read(await stage(caseB), otherAccess), unavailable)
  const second = await read(await stage(caseB))
  assert.equal(second.observedAt, secondTime)
  assert.equal(second.evidence[0].observedAt, evidenceBTime)
  assert.equal(second.recommendation.disposition, 'ask_for_evidence')

  const pendingB = await stage(caseB)
  revoke(caseB)
  assert.deepEqual(await read(pendingB), unavailable)
  assert.equal(await stage(caseB), undefined)
  const third = await read(await stage(caseA))
  assert.equal(third.investigationId, caseA)
  assign(caseB)
  assert.deepEqual(await read(pendingB), unavailable, 'a later assignment does not restore a revoked ticket')

  const signedOut = await stage(caseA)
  const expiring = await stage(caseB)
  liveSessions.get(lease.key).expiresAt = Date.now() - 1
  assert.deepEqual(await read(expiring), unavailable)
  liveSessions.delete(lease.key)
  assert.deepEqual(await read(signedOut), unavailable)
  const receiptEvents = events.filter(event => event.event === 'quick_read_returned')
  assert.deepEqual(receiptEvents.map(event => [event.investigationId, event.receipt]), [
    [caseA, first.readReceipt], [caseB, second.readReceipt], [caseA, third.readReceipt],
  ])
  assert.deepEqual(readCases, [caseA, caseB, caseA])
  assert.equal(new Set(receiptEvents.map(event => event.receipt)).size, 3)
  assert.ok(!JSON.stringify([first, second, third, events]).includes(argsA.readTicket))
})

test('assignment or session revoked while reading evidence suppresses the result', async () => {
  for (const authorizationChange of ['assignment', 'session']) {
    const fixture = recordsFixture()
    fixture.assign(caseA)
    const lease = { key: stateKey('session', 'delayed'), revision: 'active', expiresAt: Date.now() + 300_000 }
    const state = recordingDatabase()
    const [assignment] = await currentAssignments(fixture.records, issuer, subject)
    const ticket = await issueShowcaseTicket(state, issuer, subject, assignment, lease)
    let activeSession = true
    const records = { ...fixture.records, async investigation(id) {
      if (authorizationChange === 'assignment') fixture.revoke(id)
      else activeSession = false
      return fixture.records.investigation(id)
    } }
    assert.equal(await consumeShowcaseRead(state, records, async () => activeSession, issuer, subject, caseA, ticket), undefined)
    assert.equal(await state.read(stateKey('showcase-read', ticket)), undefined)
  }
})
