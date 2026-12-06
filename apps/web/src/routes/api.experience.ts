import { createFileRoute } from '@tanstack/react-router'
import { readExperience, updateExperience } from '../server/experience.server'
import { withOperatorBoundary } from '../server/hosted-runtime.server'

export const Route = createFileRoute('/api/experience')({
  server: {
    handlers: {
      GET: ({ request }) => withOperatorBoundary(() => readExperience(request)),
      POST: ({ request }) => withOperatorBoundary(() => updateExperience(request)),
    },
  },
})
