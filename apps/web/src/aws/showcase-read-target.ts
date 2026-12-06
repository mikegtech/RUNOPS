import { createPublicKey } from 'node:crypto'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { dynamoHostedState } from '../server/hosted-runtime.server.ts'
import { createShowcaseReadTarget } from '../server/quick-gateway.server.ts'
import { readShowcaseCase, showcaseAssignment, useShowcaseTicket } from '../server/showcase-case.server.ts'

const unavailable = { error: 'The investigation is unavailable.' }
let database: DynamoDBClient | undefined

export async function handler(input: unknown, context: unknown) {
  const assignment = showcaseAssignment()
  const key = process.env.RUNOPS_SHOWCASE_READ_VERIFICATION_KEY
  const table = process.env.RUNOPS_HOSTED_STATE_TABLE
  if (!assignment || !key || !table || !/^[A-Za-z0-9_.-]{3,255}$/.test(table)) return unavailable
  try {
    const verificationKey = createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' })
    if (verificationKey.asymmetricKeyType !== 'ed25519') return unavailable
    database ??= new DynamoDBClient({ region: process.env.RUNOPS_HOSTED_STATE_REGION ?? process.env.AWS_REGION ?? 'us-east-1', maxAttempts: 2 })
    const store = dynamoHostedState(database, table)
    const target = createShowcaseReadTarget({ subject: assignment.connector.subject, investigationId: assignment.investigationId,
      gatewayResource: assignment.connector.audience, gatewayId: assignment.gatewayId }, verificationKey,
      event => console.info(JSON.stringify({ ...event, lane: 'showcase_retained' })), async ticket => {
        if (!await useShowcaseTicket(store, assignment, ticket)) return
        return readShowcaseCase(assignment)
      })
    return await target(input, context)
  } catch {
    return unavailable
  }
}
