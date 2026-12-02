import { createFileRoute } from '@tanstack/react-router'
import { quickMcp } from '../server/quick-mcp.server'

export const Route = createFileRoute('/api/quick/mcp')({
  server: {
    handlers: {
      POST: ({ request }) => quickMcp(request),
      GET: () => new Response(null, { status: 405, headers: { Allow: 'POST' } }),
    },
  },
})
