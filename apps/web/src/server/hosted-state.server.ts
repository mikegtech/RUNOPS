import { createHash } from 'node:crypto'

export const validShowcaseTicket = /^[A-Za-z0-9_-]{32}$/

export interface HostedStateRecord<T> {
  revision: string
  expiresAt: number
  value: T
}

export interface HostedState {
  read<T>(key: string): Promise<HostedStateRecord<T> | undefined>
  put<T>(key: string, next: HostedStateRecord<T>, revision?: string): Promise<boolean>
  remove(key: string, revision?: string, activeAt?: number): Promise<boolean>
}

export function stateKey(kind: 'login' | 'session' | 'showcase-read', token: string) {
  return `${kind}#${createHash('sha256').update(token).digest('hex')}`
}
