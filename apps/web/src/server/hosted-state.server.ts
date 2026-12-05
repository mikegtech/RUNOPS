import { createHash } from 'node:crypto'

export interface HostedStateRecord<T> {
  revision: string
  expiresAt: number
  value: T
}

export interface HostedState {
  read<T>(key: string): Promise<HostedStateRecord<T> | undefined>
  put<T>(key: string, next: HostedStateRecord<T>, revision?: string): Promise<boolean>
  remove(key: string, revision?: string): Promise<boolean>
}

export function stateKey(kind: 'login' | 'session' | 'showcase-read', token: string) {
  return `${kind}#${createHash('sha256').update(token).digest('hex')}`
}
