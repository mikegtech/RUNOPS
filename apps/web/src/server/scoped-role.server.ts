import { AssumeRoleCommand, STSClient } from '@aws-sdk/client-sts'

export async function scopedRoleCredentials(role: string, region: string, purpose: 'runops-quick-embed' | 'runops-case-read') {
  const sts = new STSClient({ region, maxAttempts: 1 })
  try {
    const { Credentials } = await sts.send(new AssumeRoleCommand({ RoleArn: role, RoleSessionName: purpose, DurationSeconds: 900 }),
      { abortSignal: AbortSignal.timeout(5000) })
    if (!Credentials?.AccessKeyId || !Credentials.SecretAccessKey || !Credentials.SessionToken || !Credentials.Expiration) {
      throw new Error('Scoped credentials unavailable')
    }
    return { accessKeyId: Credentials.AccessKeyId, secretAccessKey: Credentials.SecretAccessKey, sessionToken: Credentials.SessionToken,
      expiration: Credentials.Expiration }
  } finally { sts.destroy() }
}
