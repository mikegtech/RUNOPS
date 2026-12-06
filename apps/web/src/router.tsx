import { createRouter } from '@tanstack/react-router'
import { createIsomorphicFn } from '@tanstack/react-start'
import { getRequestHeader } from '@tanstack/react-start/server'
import { routeTree } from './routeTree.gen'

const renderNonce = createIsomorphicFn()
  .server(() => import.meta.env.PROD && import.meta.env.BASE_URL === '/workspace/' ? getRequestHeader('x-runops-render-nonce') : undefined)
  .client(() => undefined)

export function getRouter() {
  const nonce = renderNonce()
  return createRouter({ routeTree, ssr: nonce ? { nonce } : undefined })
}
