import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { createHandler } from './lambda-entry.mjs'

const origin = 'https://runops.mikegtech.com'

function event(path, method = 'GET', properties = {}) {
  return { version: '2.0', rawPath: path, rawQueryString: '', requestContext: { http: { method } }, ...properties }
}

test('reconstructs the approved callback URL and retains private response metadata', async () => {
  const cookies = ['runops_session=one; Path=/; Secure', 'runops_login=two; Path=/; Secure']
  const handler = createHandler({
    viewerOrigin: () => origin,
    loadApp: async () => ({
      fetch(request) {
        assert.equal(request.url, origin + '/workspace/auth/callback?code=abc%2Bdef&state=one&state=two')
        assert.equal(request.headers.get('host'), null)
        assert.equal(request.headers.get('authorization'), null)
        assert.equal(request.headers.get('cookie'), 'runops_login=one; runops_session=two')
        const headers = new Headers({
          location: '/workspace/auth/complete',
          'content-security-policy': "script-src 'nonce-fixture'",
          'access-control-allow-origin': '*',
        })
        cookies.forEach(cookie => headers.append('set-cookie', cookie))
        return new Response(null, { status: 303, headers })
      },
    }),
  })
  const result = await handler(event('/workspace/auth/callback', 'GET', {
    rawQueryString: 'code=abc%2Bdef&state=one&state=two',
    headers: { Host: 'upstream.invalid', Authorization: 'unused' },
    cookies: ['runops_login=one', 'runops_session=two'],
  }))
  assert.equal(result.statusCode, 303)
  assert.equal(result.headers.location, '/workspace/auth/complete')
  assert.equal(result.headers['content-security-policy'], "script-src 'nonce-fixture'")
  assert.equal(result.headers['cache-control'], 'private, no-store')
  assert.equal(result.headers['access-control-allow-origin'], undefined)
  assert.deepEqual(result.cookies, cookies)
})

test('accepts only the hash of the exact decoded POST body', async () => {
  const body = Buffer.from('{"text":"example café"}')
  const digest = createHash('sha256').update(body).digest('hex')
  let calls = 0
  const handler = createHandler({
    viewerOrigin: () => origin,
    loadApp: async () => ({
      async fetch(request) {
        calls += 1
        assert.equal(request.headers.get('origin'), origin)
        assert.equal(request.headers.get('content-type'), 'application/json')
        assert.deepEqual(Buffer.from(await request.arrayBuffer()), body)
        return new Response('received')
      },
    }),
  })
  const post = headers => event('/workspace/api/experience', 'POST', {
    body: body.toString('base64'), isBase64Encoded: true,
    headers: { origin, 'content-type': 'application/json', ...headers },
  })
  assert.equal((await handler(post({}))).statusCode, 400)
  assert.equal((await handler(post({ 'x-amz-content-sha256': '0'.repeat(64) }))).statusCode, 400)
  const success = await handler(post({ 'x-amz-content-sha256': digest }))
  assert.equal(success.statusCode, 200)
  assert.equal(Buffer.from(success.body, 'base64').toString(), 'received')
  assert.equal(calls, 1)
})

test('only recognized workspace assets and methods reach the intended path', async () => {
  const handler = createHandler({
    viewerOrigin: () => origin,
    loadApp: async () => assert.fail('app cannot be called by this test'),
    loadAsset: async name => name === '_main.js' ? Buffer.from('const fixture = true;') : undefined,
  })
  const redirect = await handler(event('/workspace'))
  assert.equal(redirect.statusCode, 308)
  assert.equal(redirect.headers.location, '/workspace/')
  assert.equal((await handler(event('/'))).statusCode, 404)
  assert.equal((await handler(event('/workspace/', 'OPTIONS'))).statusCode, 405)
  assert.equal((await handler(event('/workspace/assets/missing.js'))).statusCode, 404)
  const asset = await handler(event('/workspace/assets/_main.js'))
  assert.equal(asset.statusCode, 200)
  assert.equal(asset.headers['content-type'], 'text/javascript; charset=utf-8')
  assert.equal(asset.headers['access-control-allow-origin'], undefined)
  const head = await handler(event('/workspace/assets/_main.js', 'HEAD'))
  assert.equal(head.statusCode, 200)
  assert.equal(head.body, '')
})
