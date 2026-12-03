import { createPrivateKey } from 'node:crypto'
import { createQuickReadInterceptor } from '../server/quick-gateway.server.ts'

const { binding, investigationId } = JSON.parse(process.env.RUNOPS_QUICK_READ_BINDING ?? 'null')
const signingKey = createPrivateKey({
  key: Buffer.from(process.env.RUNOPS_QUICK_READ_SIGNING_KEY ?? '', 'base64'),
  format: 'der',
  type: 'pkcs8',
})

export const handler = createQuickReadInterceptor(binding, investigationId, signingKey,
  outcome => console.info(JSON.stringify(outcome)), process.env.RUNOPS_QUICK_READ_ALLOW_MISSING_AUDIENCE === 'true')
