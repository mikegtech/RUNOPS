import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { createShowcaseReadInterceptor, createShowcaseReadTarget, quickProofHeader, quickReadGatewayTool } from '../src/server/quick-gateway.server.ts'
import { issueShowcaseTicket, readShowcaseCase, showcaseAssignment, showcaseWorkspace, useShowcaseTicket } from '../src/server/showcase-case.server.ts'
import { readExactReceipt } from '../src/server/showcase-receipt.server.ts'
import { approvedQuestion } from '../src/server/workspace.server.ts'

const account = '0'.repeat(12)
const issuer = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_ReadFixture'
const subject = '74189803-5b6a-4cc1-9636-2638eaef167e'
const other = '56649235-a694-48d6-9ed3-94cad1e3beb7'
const operator = { issuer, subject, owner: 'assigned-fixture', quickUserArn: `arn:aws:quicksight:us-east-1:${account}:user/default/fictional` }
const connector = { issuer, subject, clientId: 'connector-fixture', audience: 'https://connector.example.test/mcp',
  redirectUri: 'https://quick.example.test/approved-callback', scope: 'runops-investigations/invoke' }
const gatewayId = 'fixture-showcase-gateway'
const readyAt = '2026-01-01T00:00:00.000Z'
const caseKey = 'retained-fixture'
const investigationId = 'fixture-case'
const targetRef = 'fixture-target'
const retainedOwnerSubject = 'original-owner-fixture'
const makeReceipt = () => ({ ownerSubject: retainedOwnerSubject, caseKey, input: { investigationId, targetRef, question: approvedQuestion }, proof: {
  independentlyVerified: true, observedAt: readyAt, view: { investigationId, targetRef, status: 'blocked',
    evidence: [{ evidenceId: 'evidence-registry', source: 'registry', observedAt: readyAt, summary: 'A scoped fixture receipt.' }],
  },
} })

async function setup(t, receipt = makeReceipt()) {
  const directory = await mkdtemp(join(tmpdir(), 'runops-showcase-reader-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'retained.json')
  const bytes = JSON.stringify(receipt)
  await writeFile(path, bytes, { mode: 0o600, flag: 'wx' })
  const assignment = { grantId: 'approval-fixture', operator, webClientId: 'web-fixture', connector, fixedAgentId: 'fixed-fixture', gatewayId,
    approvedAt: new Date(Date.now() - 1000).toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString(),
    caseKey, investigationId, targetRef, retainedOwnerSubject, receiptSha256: createHash('sha256').update(bytes).digest('hex'),
  }
  const env = { AWS_REGION: 'us-east-1', RUNOPS_QUICK_ACCOUNT_ID: account, RUNOPS_SHOWCASE_READ_ENABLED: '1',
    RUNOPS_SHOWCASE_READ_ASSIGNMENT: JSON.stringify(assignment) }
  const active = showcaseAssignment(env)
  assert.ok(active)
  return { path, load: () => readFile(path, 'utf8'), env, assignment, active }
}

function ticketStore() {
  const records = new Map()
  return {
    async put(key, value) { if (records.has(key)) return false; records.set(key, value); return true },
    async read(key) { return records.get(key) },
    async remove(key, revision) { if (records.get(key)?.revision !== revision) return false; records.delete(key); return true },
  }
}

test('assigned hosted identity sees exactly the preserved case and no other subject or client is assigned', async t => {
  const { load, env, assignment, active } = await setup(t)
  const view = await showcaseWorkspace(active, operator, assignment.webClientId, true, assignment.fixedAgentId, load)
  assert.equal(view.investigation.source, 'retained_live_bma')
  assert.equal(view.investigation.observedAt, readyAt)
  assert.equal(view.investigation.view.evidence[0].observedAt, readyAt)
  assert.equal(view.investigation.view.targetRef, undefined)
  assert.equal(view.stagedPrompt.requiresTicket, true)
  assert.equal(view.stagedPrompt.readTicket, undefined)
  for (const [principal, client] of [[{ ...operator, subject: other }, assignment.webClientId],
    [{ ...operator, owner: 'other' }, assignment.webClientId], [operator, connector.clientId]]) {
    assert.equal(await showcaseWorkspace(active, principal, client, true, assignment.fixedAgentId, load), undefined)
  }
  assert.equal((await showcaseWorkspace(active, operator, assignment.webClientId, true, 'different-agent', load)).stagedPrompt, undefined)
  assert.equal(showcaseAssignment({ ...env, RUNOPS_SHOWCASE_READ_ENABLED: '' }), undefined)
  assert.equal(showcaseAssignment(env, Date.parse(assignment.expiresAt)), undefined)
  const invalid = { ...assignment, connector: { ...connector, subject: other } }
  assert.equal(showcaseAssignment({ ...env, RUNOPS_SHOWCASE_READ_ASSIGNMENT: JSON.stringify(invalid) }), undefined)
  assert.equal(showcaseAssignment({ ...env, RUNOPS_SHOWCASE_READ_ASSIGNMENT: JSON.stringify({ ...assignment, gatewayId: undefined }) }), undefined)
})

test('receipt reader refuses unverified, wrong historical owner, and changed input files', async t => {
  const good = await setup(t)
  await writeFile(good.path, JSON.stringify({ ...makeReceipt(), note: 'changed' }))
  assert.equal(await readShowcaseCase(good.active, good.load), undefined)
  const invalid = makeReceipt()
  invalid.proof.independentlyVerified = false
  const unverified = await setup(t, invalid)
  assert.equal(await readShowcaseCase(unverified.active, unverified.load), undefined)
  const wrongOwner = await setup(t, { ...makeReceipt(), ownerSubject: 'other-historic-owner' })
  assert.equal(await readShowcaseCase(wrongOwner.active, wrongOwner.load), undefined)
})

test('a verified retained blocked record with no evidence keeps its original time and normalized recommendation', async t => {
  const receipt = makeReceipt()
  receipt.proof.view.evidence = []
  const missingDecision = await setup(t, receipt)
  assert.equal(await readShowcaseCase(missingDecision.active, missingDecision.load), undefined)
  receipt.proof.view.recommendation = { investigationId, disposition: 'ask_for_evidence', explanationOrigin: 'runops_normalized',
    explanation: 'Evidence unavailable from the scoped sources.', evidenceIds: [] }
  const { active, load } = await setup(t, receipt)
  const result = await readShowcaseCase(active, load)
  assert.equal(result.source, 'retained_live_bma')
  assert.equal(result.observedAt, readyAt)
  assert.equal(result.view.status, 'blocked')
  assert.deepEqual(result.view.evidence, [])
  assert.deepEqual(result.view.recommendation, receipt.proof.view.recommendation)
})

test('receipt transport reads only the approved partition and preserves the reviewed bytes', async t => {
  const { active, load } = await setup(t)
  const reviewed = await load()
  const calls = []
  const client = { async send(command) { calls.push(command.input); return { Item: { receiptJson: { S: reviewed } } } } }
  const result = await readShowcaseCase(active, () => readExactReceipt(client, 'fixture-table', 'approved-partition'))
  assert.equal(result.source, 'retained_live_bma')
  assert.deepEqual(calls, [{ TableName: 'fixture-table', Key: { caseKey: { S: 'approved-partition' } },
    ProjectionExpression: 'receiptJson', ConsistentRead: true }])
})

test('strict connector identity and a single workspace ticket allow one matched backend read', async t => {
  const { active, load } = await setup(t)
  const accessKey = await generateKeyPair('RS256')
  const jwk = { ...await exportJWK(accessKey.publicKey), kid: 'fixture', alg: 'RS256', use: 'sig' }
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(String(url), issuer + '/.well-known/jwks.json')
    return Response.json({ keys: [jwk] })
  })
  const token = async (extra = {}) => new SignJWT({ iss: issuer, sub: subject, aud: connector.audience,
    token_use: 'access', client_id: connector.clientId, scope: connector.scope, ...extra })
    .setProtectedHeader({ alg: 'RS256', kid: jwk.kid }).setIssuedAt().setExpirationTime('2m').sign(accessKey.privateKey)
  const key = generateKeyPairSync('ed25519')
  const events = []
  const audit = event => events.push(event)
  const interceptor = createShowcaseReadInterceptor(connector, investigationId, key.privateKey, audit)
  const store = ticketStore()
  const readTicket = await issueShowcaseTicket(store, active)
  const args = { investigationId, readTicket }
  const read = async ticket => await useShowcaseTicket(store, active, ticket) ? readShowcaseCase(active, load) : undefined
  const target = createShowcaseReadTarget({ subject, investigationId, gatewayResource: connector.audience, gatewayId }, key.publicKey, audit, read)
  const call = (access, arguments_ = args, name = quickReadGatewayTool) => ({ interceptorInputVersion: '1.0', mcp: { gatewayRequest: {
    headers: { Authorization: `Bearer ${access}` }, body: { id: 1, jsonrpc: '2.0', method: 'tools/call', params: { name, arguments: arguments_ } },
  } } })
  for (const claims of [{ sub: other }, { client_id: 'web-fixture' }, { aud: undefined }, { aud: 'https://other.example.test/mcp' }, { scope: 'other/read' }]) {
    const denied = await interceptor(call(await token(claims)))
    assert.equal(denied.mcp.transformedGatewayResponse.statusCode, 403)
  }
  const access = await token()
  assert.equal((await interceptor(call(access, { investigationId }))).mcp.transformedGatewayResponse.statusCode, 403)
  assert.equal((await interceptor(call(access, args, 'runops_start_investigation'))).mcp.transformedGatewayResponse.statusCode, 403)
  assert.equal((await interceptor(call(access, { ...args, investigationId: 'alternate' }))).mcp.transformedGatewayResponse.statusCode, 403)
  const requests = await Promise.all([interceptor(call(access)), interceptor(call(access))])
  assert.ok(requests.every(result => Object.keys(result.mcp.transformedGatewayRequest.headers).join() === quickProofHeader))
  const context = (result, gateway = { bedrockAgentCoreGatewayId: gatewayId }) => ({ clientContext: { custom: { bedrockAgentCoreMessageVersion: '1.0',
    bedrockAgentCoreToolName: quickReadGatewayTool, bedrockAgentCorePropagatedHeaders: result.mcp.transformedGatewayRequest.headers,
    ...gateway,
  } } })
  assert.deepEqual(await target(args, {}), { error: 'The investigation is unavailable.' })
  for (const gateway of [{}, { bedrockAgentCoreGatewayId: 'wrong-showcase-gateway' }]) {
    assert.deepEqual(await target(args, context(requests[0], gateway)), { error: 'The investigation is unavailable.' })
    assert.equal(events.at(-1).reason, 'invoking_gateway')
  }
  const otherTarget = createShowcaseReadTarget({ subject, investigationId, gatewayResource: 'https://different.example.test/mcp', gatewayId }, key.publicKey, audit, read)
  assert.deepEqual(await otherTarget(args, context(requests[0])), { error: 'The investigation is unavailable.' })
  const changed = await issueShowcaseTicket(store, active)
  assert.deepEqual(await target({ investigationId, readTicket: changed }, context(requests[0])), { error: 'The investigation is unavailable.' })
  const replies = await Promise.all(requests.map(request => target(args, context(request))))
  const successful = replies.filter(reply => reply.readReceipt)
  assert.equal(successful.length, 1)
  assert.equal(successful[0].source, 'retained_live_bma')
  assert.equal(successful[0].observedAt, readyAt)
  assert.equal(successful[0].targetRef, undefined)
  assert.ok(!JSON.stringify(successful).includes(readTicket))
  const returned = events.filter(event => event.event === 'quick_read_returned')
  assert.equal(returned.length, 1)
  assert.equal(returned[0].receipt, successful[0].readReceipt)
  assert.ok(!JSON.stringify(events).includes(readTicket))
})
