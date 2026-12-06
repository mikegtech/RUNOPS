import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { authorizedReturnPath, createHostedLogin, hostedConfig, hostedLogoutUrl, hostMatches } from '../src/server/hosted-auth.server.ts'
import { dynamoHostedState } from '../src/server/hosted-runtime.server.ts'

const origin = 'https://workspace.example.test'
const issuer = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_TestPool'
const domain = 'https://unused-fixture.auth.us-east-1.amazoncognito.com'
const clientId = 'testclient'
const provider = 'FixtureProvider'
const sub = 'assigned-subject'
const userArn = 'arn:aws:quicksight:us-east-1:' + '0'.repeat(12) + ':user/default/fixture'
const identity = { owner: 'opaque-operator', quickUserArn: userArn, issuer, subject: sub }
const config = { origin, issuer, domain, clientId, provider, operators: new Map([[sub, identity]]) }
const callback = origin + '/workspace/auth/callback'
const api = origin + '/workspace/api/experience'
const signInRequest = () => new Request(api, { method: 'POST', headers: { origin } })
const sessionRequest = cookie => new Request(api, { method: 'POST', headers: { origin, cookie } })
const callbackRequest = (cookie, state) => new Request(`${callback}?code=fixture-code&state=${state}`, { headers: { cookie } })
const { privateKey, publicKey } = await generateKeyPair('RS256')
const jwk = { ...await exportJWK(publicKey), kid: 'fixture-key', alg: 'RS256', use: 'sig' }

function memoryStore() {
  const data = new Map()
  return {
    async read(key) { return structuredClone(data.get(key)) },
    async put(key, record, revision) {
      if (revision === undefined ? data.has(key) : data.get(key)?.revision !== revision) return false
      data.set(key, structuredClone(record))
      return true
    },
    async remove(key, revision) {
      if (revision !== undefined && data.get(key)?.revision !== revision) return false
      data.delete(key)
      return true
    },
  }
}

function harness(claims = {}, pause) {
  const store = memoryStore()
  let authorization
  let exchanges = 0
  const fetcher = async (url, options) => {
    if (String(url) === issuer + '/.well-known/jwks.json') return Response.json({ keys: [jwk] })
    assert.equal(String(url), domain + '/oauth2/token')
    exchanges++
    assert.equal(options.redirect, 'error')
    assert.equal(options.body.get('redirect_uri'), callback)
    assert.equal(options.body.get('client_id'), clientId)
    assert.equal(options.body.get('code'), 'fixture-code')
    assert.equal(options.body.get('grant_type'), 'authorization_code')
    const challenge = createHash('sha256').update(options.body.get('code_verifier')).digest('base64url')
    assert.equal(challenge, authorization.searchParams.get('code_challenge'))
    await pause?.()
    const token = await new SignJWT({ iss: issuer, aud: clientId, sub, token_use: 'id', nonce: authorization.searchParams.get('nonce'),
      identities: [{ providerName: provider, providerType: 'OIDC' }], email: 'fixture@example.test', ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: jwk.kid }).setIssuedAt().setExpirationTime(claims.exp ?? '4m').sign(privateKey)
    return Response.json({ id_token: token, access_token: 'dummy-access', refresh_token: 'dummy-refresh' })
  }
  const worker = () => createHostedLogin(store, fetcher)
  return { worker, exchanges: () => exchanges, async start(first = worker(), returnPath) {
    const response = await first.start(signInRequest(), config, returnPath)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('set-cookie'), /^__Host-runops_login=.{43}; Path=\/; Secure; HttpOnly; SameSite=Lax;/)
    authorization = new URL((await response.json()).authorizationUrl)
    assert.equal(authorization.origin, domain)
    assert.equal(authorization.searchParams.get('redirect_uri'), callback)
    assert.equal(authorization.searchParams.get('identity_provider'), provider)
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256')
    const cookie = response.headers.get('set-cookie').split(';')[0]
    const state = authorization.searchParams.get('state')
    return { cookie, state }
  } }
}

test('Cognito code and browser-cookie transaction survive separate workers and complete only once', async () => {
  const fixture = harness()
  const { state, cookie } = await fixture.start(fixture.worker(), '/workspace/settings')
  const req = () => callbackRequest(cookie, state)
  const results = await Promise.all([fixture.worker().callback(req(), config), fixture.worker().callback(req(), config)])
  assert.equal(fixture.exchanges(), 1)
  assert.equal(results.filter(value => value.headers.get('location') === '/workspace/auth/complete').length, 1)
  assert.ok(results.every(value => !value.headers.has('set-cookie') && value.headers.get('cache-control') === 'private, no-store'))
  const completion = await Promise.all([fixture.worker().finish(sessionRequest(cookie), config), fixture.worker().finish(sessionRequest(cookie), config)])
  assert.deepEqual(completion.filter(Boolean).map(value => value.identity), [identity])
  assert.deepEqual(completion.filter(Boolean).map(value => value.returnPath), ['/workspace/settings'])
  assert.equal(new URL(hostedLogoutUrl(config)).searchParams.get('logout_uri'), origin + '/workspace/signed-out')
})

test('checks the exact browser origin, callback state and single host-only cookie before exchanging code', async () => {
  const fixture = harness()
  const worker = fixture.worker()
  const { state, cookie } = await fixture.start(worker)
  assert.equal((await worker.start(new Request(api, { method: 'POST', headers: { origin: 'null' } }), config)).status, 404)
  for (const request of [callbackRequest('', state), callbackRequest(cookie, 'wrong'), callbackRequest(`${cookie}; ${cookie}`, state),
    new Request(`${callback}?state=${state}&state=${state}&code=fixture-code`, { headers: { cookie } })]) {
    assert.match((await worker.callback(request, config)).headers.get('location'), /signed-out/)
  }
  assert.equal(fixture.exchanges(), 0)
  assert.equal(hostMatches(new Request('https://unexpected.example.test/workspace/auth/callback'), config, '/auth/callback'), false)
})

test('accepts only a signed, current ID token for the pinned client, IdP, nonce and assigned subject', async () => {
  for (const claims of [{ aud: 'other-client' }, { iss: 'https://other.example.test' }, { nonce: 'wrong' }, { token_use: 'access' },
    { sub: 'unassigned', nonce: 'wrong' }, { identities: [{ providerName: provider, providerType: 'SAML' }] }, { identities: [] }, { exp: 1 }]) {
    const fixture = harness(claims)
    const { state, cookie } = await fixture.start()
    const response = await fixture.worker().callback(callbackRequest(cookie, state), config)
    assert.equal(response.headers.get('location'), '/workspace/signed-out?reason=sign-in')
    assert.equal(await fixture.worker().finish(sessionRequest(cookie), config), undefined)
  }
})

test('a verified unassigned subject gets access instructions while canceled sign-in can be retried', async () => {
  const unassigned = harness({ sub: 'unassigned' })
  const { state, cookie } = await unassigned.start()
  const denied = await unassigned.worker().callback(callbackRequest(cookie, state), config)
  assert.equal(denied.headers.get('location'), '/workspace/signed-out?reason=unassigned')
  assert.equal(denied.headers.has('set-cookie'), false)
  assert.equal(await unassigned.worker().finish(sessionRequest(cookie), config), undefined)
  const canceled = harness()
  const attempt = await canceled.start(canceled.worker(), '/workspace/settings')
  const req = new Request(callback + '?error=access_denied&state=' + attempt.state, { headers: { cookie: attempt.cookie } })
  assert.equal((await canceled.worker().callback(req, config)).headers.get('location'), '/workspace/signed-out?reason=sign-in#/workspace/settings')
  assert.equal(canceled.exchanges(), 0)
})

test('returns to a workspace destination and only opens the investigation in the verified operator view', () => {
  const investigation = '/workspace/investigations/assigned-case'
  assert.equal(authorizedReturnPath('/workspace/settings'), '/workspace/settings')
  assert.equal(authorizedReturnPath(investigation, 'assigned-case'), investigation)
  assert.equal(authorizedReturnPath(investigation, ['another-assignment', 'assigned-case']), investigation)
  assert.equal(authorizedReturnPath(investigation, ['another-assignment']), '/workspace/investigations')
  assert.equal(authorizedReturnPath(investigation, 'different-case'), '/workspace/investigations')
  assert.equal(authorizedReturnPath(investigation), '/workspace/investigations')
  for (const path of [undefined, 'https://example.test', '//example.test', '/workspace/auth/complete', '/workspace/api/experience',
    '/workspace/settings/..', '/workspace/investigations/%2Fsettings']) assert.equal(authorizedReturnPath(path), '/workspace/')
})

test('logout cancellation cannot restore a pending sign-in after its token exchange completes', async () => {
  const began = Promise.withResolvers()
  const continueExchange = Promise.withResolvers()
  const fixture = harness({}, async () => { began.resolve(); await continueExchange.promise })
  const { state, cookie } = await fixture.start()
  const pending = fixture.worker().callback(callbackRequest(cookie, state), config)
  await began.promise
  await fixture.worker().cancel(sessionRequest(cookie))
  continueExchange.resolve()
  assert.match((await pending).headers.get('location'), /signed-out/)
  assert.equal(await fixture.worker().finish(sessionRequest(cookie), config), undefined)
})

test('requires an explicit one-to-one issuer, operator and account-scoped Quick mapping', () => {
  const env = { RUNOPS_HOSTED_OPERATOR: '1', RUNOPS_QUICK_ALLOWED_ORIGIN: origin, RUNOPS_COGNITO_DOMAIN: domain,
    RUNOPS_COGNITO_ISSUER: issuer, RUNOPS_COGNITO_CLIENT_ID: clientId, RUNOPS_COGNITO_PROVIDER: provider, AWS_REGION: 'us-east-1',
    RUNOPS_QUICK_ACCOUNT_ID: '0'.repeat(12) }
  const mapping = { iss: issuer, sub, operatorRef: identity.owner, quickUserArn: userArn }
  assert.deepEqual(hostedConfig({ ...env, RUNOPS_HOSTED_OPERATORS: JSON.stringify([mapping]) })?.operators.get(sub), identity)
  assert.equal(hostedConfig({ ...env, RUNOPS_HOSTED_OPERATORS: JSON.stringify([{ ...mapping, displayName: 'Fixture Operator' }]) })
    ?.operators.get(sub)?.displayName, 'Fixture Operator')
  assert.equal(hostedConfig({ ...env, RUNOPS_HOSTED_OPERATORS: '[]' })?.operators.size, 0)
  for (const invalid of [[{ ...mapping, iss: origin }], [{ ...mapping, quickUserArn: userArn.replace('0'.repeat(12), '1'.repeat(12)) }],
    [mapping, { ...mapping, sub: 'second-subject' }], [{ ...mapping, sub: undefined }], [{ ...mapping, displayName: ' ' }]]) {
    assert.equal(hostedConfig({ ...env, RUNOPS_HOSTED_OPERATORS: JSON.stringify(invalid) }), undefined)
  }
})

test('durable storage reads consistently and conditionally claims, consumes and revokes exact keys', async () => {
  const calls = []
  const store = dynamoHostedState({ async send(command) {
    calls.push([command.constructor.name, command.input])
    if (command.input.ExpressionAttributeValues?.[':old'].S === 'lost-race') throw new ConditionalCheckFailedException({ $metadata: {} })
    return { Item: { revision: { S: 'accepted' }, expiresAt: { N: String(Math.ceil(Date.now() / 1000) + 60) }, value: { S: '{}' } } }
  } }, 'fixture-table')
  const record = { revision: 'accepted', expiresAt: Date.now() + 60_000, value: { ready: true } }
  assert.equal(await store.put('login#fixture', record), true)
  assert.equal(await store.put('login#fixture', record, 'lost-race'), false)
  assert.equal((await store.read('login#fixture')).revision, 'accepted')
  assert.equal(await store.remove('login#fixture', 'accepted'), true)
  assert.equal(await store.remove('session#fixture'), true)
  assert.deepEqual(calls.map(([name, input]) => [name, input.ConditionExpression, input.ConsistentRead]), [
    ['PutItemCommand', 'attribute_not_exists(stateKey)', undefined], ['PutItemCommand', 'revision = :old', undefined],
    ['GetItemCommand', undefined, true], ['DeleteItemCommand', 'revision = :old', undefined], ['DeleteItemCommand', undefined, undefined],
  ])
})
