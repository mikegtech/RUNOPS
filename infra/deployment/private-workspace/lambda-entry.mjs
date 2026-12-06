import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

const methods = new Set(['GET', 'HEAD', 'POST'])
const requestHeaders = [
  'accept', 'content-type', 'cookie', 'origin', 'x-amz-content-sha256',
]
const assetTypes = new Map([
  ['js', 'text/javascript; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'],
  ['svg', 'image/svg+xml'],
  ['png', 'image/png'],
  ['woff2', 'font/woff2'],
])
const noContentCsp = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"

function response(status, headers = {}) {
  return new Response(null, { status, headers })
}

async function lambdaResponse(result, method) {
  const headers = new Headers(result.headers)
  const cookies = headers.getSetCookie()
  for (const name of ['set-cookie', 'content-length', 'connection', 'transfer-encoding',
    'access-control-allow-origin', 'access-control-allow-credentials']) headers.delete(name)
  headers.set('cache-control', 'private, no-store')
  headers.set('referrer-policy', 'no-referrer')
  headers.set('x-content-type-options', 'nosniff')
  if (!headers.has('content-security-policy')) headers.set('content-security-policy', noContentCsp)
  const bytes = method === 'HEAD' || !result.body ? undefined : Buffer.from(await result.arrayBuffer())
  return {
    statusCode: result.status,
    headers: Object.fromEntries(headers),
    ...(cookies.length ? { cookies } : {}),
    body: bytes?.toString('base64') ?? '',
    isBase64Encoded: Boolean(bytes),
  }
}

function canonicalPath(path) {
  return typeof path === 'string' && /^\/workspace\/[A-Za-z0-9._/-]*$/.test(path)
    && !path.includes('//') && path.split('/').every(segment => segment !== '.' && segment !== '..')
}

export function createHandler({ loadApp, loadAsset, viewerOrigin }) {
  return async function handler(event) {
    const method = event?.requestContext?.http?.method
    try {
      if (event?.version !== '2.0') return lambdaResponse(response(400), method)
      if (!methods.has(method)) return lambdaResponse(response(405, { allow: 'GET, HEAD, POST' }), method)
      const path = event.rawPath
      if (path === '/workspace' && method !== 'POST') {
        return lambdaResponse(response(308, { location: '/workspace/' }), method)
      }
      if (!canonicalPath(path)) return lambdaResponse(response(404), method)
      if (path.startsWith('/workspace/assets/')) {
        const name = /^\/workspace\/assets\/([A-Za-z0-9_-][A-Za-z0-9._-]*)$/.exec(path)?.[1]
        const type = assetTypes.get(name?.split('.').at(-1))
        if (!type || method === 'POST') return lambdaResponse(response(404), method)
        const bytes = await loadAsset(name)
        if (bytes === undefined) return lambdaResponse(response(404), method)
        return lambdaResponse(new Response(bytes, { headers: { 'content-type': type } }), method)
      }

      const origin = viewerOrigin()
      if (!origin) return lambdaResponse(response(503), method)
      const approved = new URL(origin)
      if (approved.protocol !== 'https:' || approved.origin !== origin) {
        return lambdaResponse(response(503), method)
      }
      const query = event.rawQueryString ?? ''
      if (typeof query !== 'string' || /[#\r\n]/.test(query)) return lambdaResponse(response(400), method)
      const incoming = new Headers(event.headers)
      const headers = new Headers()
      for (const name of requestHeaders) {
        if (incoming.has(name)) headers.set(name, incoming.get(name))
      }
      if (Array.isArray(event.cookies) && event.cookies.length) {
        headers.set('cookie', event.cookies.join('; '))
      }

      let body
      if (method === 'POST') {
        body = Buffer.from(event.body ?? '', event.isBase64Encoded ? 'base64' : 'utf8')
        const digest = createHash('sha256').update(body).digest('hex')
        if (headers.get('x-amz-content-sha256') !== digest) return lambdaResponse(response(400), method)
      }

      const app = await loadApp()
      const url = origin + path + (query ? '?' + query : '')
      return await lambdaResponse(await app.fetch(new Request(url, { method, headers, body })), method)
    } catch {
      return lambdaResponse(response(500), method)
    }
  }
}

export const handler = createHandler({
  viewerOrigin: () => process.env.RUNOPS_QUICK_ALLOWED_ORIGIN,
  loadApp: async () => (await import('./dist/server/server.js')).default,
  loadAsset: async name => {
    try {
      return await readFile(new URL('./dist/client/assets/' + name, import.meta.url))
    } catch (error) {
      if (error.code === 'ENOENT') return undefined
      throw error
    }
  },
})
