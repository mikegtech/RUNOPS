import { createPublicKey } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createQuickReadTarget } from '../server/quick-gateway.server.ts'
import { loadWorkspace } from '../server/workspace.server.ts'

// Provided by the Node.js Lambda runtime. Keep its credentials in the execution role.
const { DynamoDBClient, PutItemCommand } = createRequire(import.meta.url)('@aws-sdk/client-dynamodb')
const database = new DynamoDBClient({ maxAttempts: 1 })
const table = process.env.RUNOPS_QUICK_READ_TABLE
const verificationKey = createPublicKey({
  key: Buffer.from(process.env.RUNOPS_QUICK_READ_VERIFICATION_KEY ?? '', 'base64'),
  format: 'der',
  type: 'spki',
})

async function claimReceipt(receipt: string, expiresAt: number) {
  try {
    await database.send(new PutItemCommand({
      TableName: table, Item: { receipt: { S: receipt }, expiresAt: { N: String(expiresAt) } },
      ConditionExpression: 'attribute_not_exists(receipt)',
    }))
    return true
  } catch (error) {
    if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false
    throw error
  }
}

async function prepare() {
  const gatewayId = process.env.RUNOPS_QUICK_READ_GATEWAY_ID
  if (!gatewayId) throw new Error('Expected Gateway ID is unavailable.')
  const directory = await mkdtemp('/tmp/runops-read-')
  const caseReceiptFile = join(directory, 'retained.json')
  const configPath = join(directory, 'workspace.json')
  const config = JSON.parse(await readFile(new URL('./workspace.json', import.meta.url), 'utf8'))
  await writeFile(caseReceiptFile, await readFile(new URL('./retained.json', import.meta.url)), { mode: 0o600, flag: 'wx' })
  await writeFile(configPath, JSON.stringify({
    ...config, ledgerDirectory: directory, caseReceiptFile, quickReadOnly: true, transportVerified: false,
    caseReaderModule: fileURLToPath(new URL('./case-adapter.mjs', import.meta.url)),
  }), { mode: 0o600, flag: 'wx' })
  process.env.RUNOPS_WORKSPACE_FILE = configPath
  const workspace = await loadWorkspace()
  if (!workspace?.ownerSubject || !workspace.oauth) throw new Error('The private RUNOPS mapping is unavailable.')
  return createQuickReadTarget({
    subject: workspace.ownerSubject, investigationId: workspace.boundCase.investigationId, gatewayResource: workspace.oauth.audience, gatewayId,
  }, verificationKey, claimReceipt, outcome => console.info(JSON.stringify(outcome)))
}

let target: ReturnType<typeof prepare> | undefined
export async function handler(input: unknown, context: unknown) {
  target ??= prepare().catch(error => {
    target = undefined
    throw error
  })
  return (await target)(input, context)
}
