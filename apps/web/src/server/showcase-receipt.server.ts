import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb'
import { scopedRoleCredentials } from './scoped-role.server.ts'

export interface ShowcaseRecords {
  assignments(principalKey: string): Promise<string | undefined>
  investigation(investigationId: string): Promise<{ recordJson: string; receiptJson: string } | undefined>
}

export function dynamoShowcaseRecords(client: Pick<DynamoDBClient, 'send'>, table: string, partition: string): ShowcaseRecords {
  async function read(recordKey: string, attributes: string) {
    const { Item } = await client.send(new GetItemCommand({ TableName: table,
      Key: { caseKey: { S: partition }, recordKey: { S: recordKey } },
      ProjectionExpression: attributes, ConsistentRead: true }), { abortSignal: AbortSignal.timeout(5000) })
    return Item
  }
  return {
    async assignments(principalKey) {
      return (await read('operator#' + principalKey, 'assignmentsJson'))?.assignmentsJson?.S
    },
    async investigation(investigationId) {
      const item = await read('investigation#' + investigationId, 'recordJson, receiptJson')
      if (item?.recordJson?.S && item.receiptJson?.S) return { recordJson: item.recordJson.S, receiptJson: item.receiptJson.S }
    },
  }
}

let connection: { role: string; region: string; client: DynamoDBClient } | undefined

export function hostedShowcaseRecords() {
  const { RUNOPS_SHOWCASE_CASE_TABLE: table, RUNOPS_SHOWCASE_CASE_PARTITION: partition,
    RUNOPS_SHOWCASE_CASE_READER_ROLE_ARN: role } = process.env
  const region = process.env.RUNOPS_HOSTED_STATE_REGION ?? process.env.AWS_REGION ?? 'us-east-1'
  if (!table || !/^runops-private-[A-Za-z0-9_.-]{1,80}$/.test(table) || table === process.env.RUNOPS_HOSTED_STATE_TABLE
    || !partition || !/^[A-Za-z0-9_.:#-]{1,256}$/.test(partition)
    || !role || !/^arn:aws:iam::[0-9]{12}:role\/runops-private-case-reader-[A-Za-z0-9_-]{1,36}$/.test(role)) return
  if (connection?.role !== role || connection.region !== region) {
    connection?.client.destroy()
    connection = { role, region, client: new DynamoDBClient({ region, maxAttempts: 1,
      credentials: () => scopedRoleCredentials(role, region, 'runops-case-read') }) }
  }
  return dynamoShowcaseRecords(connection.client, table, partition)
}
