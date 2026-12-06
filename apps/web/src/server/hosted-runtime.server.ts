import { ConditionalCheckFailedException, DeleteItemCommand, DynamoDBClient, GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb'
import { createHostedLogin } from './hosted-auth.server.ts'
import type { SessionLease } from './showcase-case.server.ts'
import type { HostedState } from './hosted-state.server.ts'

export function dynamoHostedState(client: DynamoDBClient, table: string): HostedState {
  return {
    async read<T>(key: string) {
      const { Item } = await client.send(new GetItemCommand({ TableName: table, Key: { stateKey: { S: key } }, ConsistentRead: true }))
      const revision = Item?.revision?.S
      const expiresAt = Number(Item?.expiresAt?.N) * 1000
      if (!revision || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || !Item?.value?.S) return
      return { revision, expiresAt, value: JSON.parse(Item.value.S) as T }
    },
    async put(key, next, revision) {
      try {
        await client.send(new PutItemCommand({ TableName: table, Item: { stateKey: { S: key }, revision: { S: next.revision },
          expiresAt: { N: String(Math.floor(next.expiresAt / 1000)) }, value: { S: JSON.stringify(next.value) } },
          ...(revision === undefined ? { ConditionExpression: 'attribute_not_exists(stateKey)' } : {
            ConditionExpression: 'revision = :old', ExpressionAttributeValues: { ':old': { S: revision } },
          }),
        }))
        return true
      } catch (error) {
        if (error instanceof ConditionalCheckFailedException) return false
        throw error
      }
    },
    async remove(key, revision, activeAt) {
      try {
        await client.send(new DeleteItemCommand({ TableName: table, Key: { stateKey: { S: key } },
          ...(revision === undefined ? {} : {
            ConditionExpression: activeAt === undefined ? 'revision = :old' : 'revision = :old AND expiresAt > :now',
            ExpressionAttributeValues: { ':old': { S: revision },
              ...(activeAt === undefined ? {} : { ':now': { N: String(Math.floor(activeAt / 1000)) } }),
            },
          }),
        }))
        return true
      } catch (error) {
        if (error instanceof ConditionalCheckFailedException) return false
        throw error
      }
    },
  }
}

export async function currentSessionLease(client: Pick<DynamoDBClient, 'send'>, table: string, lease: SessionLease) {
  if (!/^session#[a-f0-9]{64}$/.test(lease.key) || lease.expiresAt <= Date.now()) return false
  const { Item } = await client.send(new GetItemCommand({ TableName: table, Key: { stateKey: { S: lease.key } },
    ProjectionExpression: 'revision, expiresAt', ConsistentRead: true }), { abortSignal: AbortSignal.timeout(5000) })
  return Item?.revision?.S === lease.revision && Number(Item.expiresAt?.N) * 1000 > Date.now()
}

let runtime: { table: string; region: string; client: DynamoDBClient; store: HostedState; login: ReturnType<typeof createHostedLogin> } | undefined

export function hostedRuntime() {
  const table = process.env.RUNOPS_HOSTED_STATE_TABLE
  const region = process.env.RUNOPS_HOSTED_STATE_REGION ?? process.env.AWS_REGION ?? 'us-east-1'
  if (process.env.RUNOPS_HOSTED_OPERATOR !== '1' || !table || !/^[A-Za-z0-9_.-]{3,255}$/.test(table)) return
  if (runtime?.table !== table || runtime.region !== region) {
    runtime?.client.destroy()
    const client = new DynamoDBClient({ region, maxAttempts: 2 })
    const store = dynamoHostedState(client, table)
    runtime = { table, region, client, store, login: createHostedLogin(store) }
  }
  return runtime
}

export function authServiceUnavailable() {
  return Response.json({ error: 'Operator access is temporarily unavailable.' }, {
    status: 503, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  })
}

export async function withOperatorBoundary(action: () => Response | Promise<Response>) {
  try { return await action() }
  catch { return authServiceUnavailable() }
}
