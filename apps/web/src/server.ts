import { randomBytes } from 'node:crypto'
import { createServerEntry, createStartHandler, defaultStreamHandler } from '@tanstack/react-start/server'
import { quickFrameOrigin } from './server/hosted-auth.server'

const handler = createStartHandler(defaultStreamHandler)

export default createServerEntry({
  async fetch(request, options) {
    if (!import.meta.env.PROD || import.meta.env.BASE_URL !== '/workspace/') return handler(request, options)
    const nonce = randomBytes(24).toString('base64')
    const internal = new Headers(request.headers)
    internal.set('x-runops-render-nonce', nonce)
    const response = await handler(new Request(request, { headers: internal }), options)
    const headers = new Headers(response.headers)
    const frame = process.env.RUNOPS_HOSTED_QUICK_EMBED === '1' ? quickFrameOrigin() : undefined
    headers.set('Cache-Control', 'private, no-store')
    headers.set('Referrer-Policy', 'no-referrer')
    headers.set('X-Content-Type-Options', 'nosniff')
    headers.set('Content-Security-Policy', [
      "default-src 'none'", `script-src 'nonce-${nonce}' 'strict-dynamic'`, "connect-src 'self'",
      `style-src 'self' 'nonce-${nonce}'`, "style-src-attr 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'",
      `frame-src ${frame ?? "'none'"}`, "frame-ancestors 'none'", "worker-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
    ].join('; '))
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  },
})
