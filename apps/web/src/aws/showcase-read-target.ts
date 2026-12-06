import { createPublicKey } from 'node:crypto'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { currentSessionLease, dynamoHostedState } from '../server/hosted-runtime.server.ts'
import { createShowcaseReadTarget } from '../server/quick-gateway.server.ts'
import { consumeShowcaseRead, showcaseReadConfig } from '../server/showcase-case.server.ts'
import { hostedShowcaseRecords } from '../server/showcase-receipt.server.ts'

const unavailable = { error: 'The investigation is unavailable.' }
let database: DynamoDBClient | undefined

export async function handler(input: unknown, context: unknown) {
  const config = showcaseReadConfig()
  const key = process.env.RUNOPS_SHOWCASE_READ_VERIFICATION_KEY
  const table = process.env.RUNOPS_HOSTED_STATE_TABLE
  if (!config || !key || !table || !/^[A-Za-z0-9_.-]{3,255}$/.test(table)) return unavailable
  try {
    const verificationKey = createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' })
    const records = hostedShowcaseRecords()
    if (verificationKey.asymmetricKeyType !== 'ed25519' || !records) return unavailable
    const client = database ??= new DynamoDBClient({ region: process.env.RUNOPS_HOSTED_STATE_REGION ?? process.env.AWS_REGION ?? 'us-east-1', maxAttempts: 2 })
    const store = dynamoHostedState(client, table)
    const target = createShowcaseReadTarget({ gatewayResource: config.connector.audience, gatewayId: config.gatewayId }, verificationKey,
      event => console.info(JSON.stringify({ ...event, lane: 'showcase_retained' })), (subject, investigationId, ticket) =>
        consumeShowcaseRead(store, records, lease => currentSessionLease(client, table, lease),
          config.connector.issuer, subject, investigationId, ticket))
    return await target(input, context)
  } catch {
    return unavailable
  }
}
