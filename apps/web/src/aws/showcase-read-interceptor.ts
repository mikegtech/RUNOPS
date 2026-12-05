import { createPrivateKey } from 'node:crypto'
import { createShowcaseReadInterceptor } from '../server/quick-gateway.server.ts'
import { showcaseAssignment } from '../server/showcase-case.server.ts'

const unavailable = { interceptorOutputVersion: '1.0', mcp: { transformedGatewayResponse: { statusCode: 403,
  body: { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'The investigation is unavailable.' } },
} } }

export async function handler(event: unknown) {
  const assignment = showcaseAssignment()
  const key = process.env.RUNOPS_SHOWCASE_READ_SIGNING_KEY
  if (!assignment || !key) return unavailable
  try {
    const signingKey = createPrivateKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'pkcs8' })
    if (signingKey.asymmetricKeyType !== 'ed25519') return unavailable
    return await createShowcaseReadInterceptor(assignment.connector, assignment.investigationId, signingKey,
      event => console.info(JSON.stringify({ ...event, lane: 'showcase_retained' })))(event)
  } catch {
    return unavailable
  }
}
