import { createFileRoute, notFound } from '@tanstack/react-router'
import { isDestination } from '../product/routes'

export const Route = createFileRoute('/_operator/$section')({
  beforeLoad({ params }) {
    if (!isDestination(params.section)) throw notFound()
  },
})
