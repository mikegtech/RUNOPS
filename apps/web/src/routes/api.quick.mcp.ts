import { createFileRoute } from '@tanstack/react-router'
import { quickMcp } from '../server/quick-mcp.server'
import { unavailable } from '../server/hosted-auth.server'

export const Route = createFileRoute('/api/quick/mcp')({
  server: {
    handlers: {
      POST: ({ request }) => import.meta.env.BASE_URL === '/workspace/' ? unavailable() : quickMcp(request),
      GET: () => import.meta.env.BASE_URL === '/workspace/' ? unavailable() : new Response(null, { status: 405, headers: { Allow: 'POST' } }),
    },
  },
})
