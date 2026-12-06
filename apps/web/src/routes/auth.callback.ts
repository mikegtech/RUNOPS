import { createFileRoute } from '@tanstack/react-router'
import { finishHostedCallback } from '../server/experience.server'
import { withOperatorBoundary } from '../server/hosted-runtime.server'

export const Route = createFileRoute('/auth/callback')({
  server: { handlers: { GET: ({ request }) => withOperatorBoundary(() => finishHostedCallback(request)) } },
})
