import { createFileRoute } from '@tanstack/react-router'
import { readExperience, updateExperience } from '../server/experience.server'

export const Route = createFileRoute('/api/experience')({
  server: {
    handlers: {
      GET: ({ request }) => readExperience(request),
      POST: ({ request }) => updateExperience(request),
    },
  },
})
