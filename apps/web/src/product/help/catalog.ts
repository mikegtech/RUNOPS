import data from './catalog.json'
import type { IconName } from '../icons'
import type { Destination } from '../routes'

export const integrationIds = ['bma', 'runtime', 'registry', 'gateway', 'omni', 'coding', 'identity', 'iam', 'continuum', 'quick', 'acp', 'gdb', 'cloudwatch'] as const
export type IntegrationId = typeof integrationIds[number]
export type ExecutionProvider = 'bedrock-managed-agents' | 'agentcore-runtime' | 'openai-codex' | 'claude-code' | 'claude-managed-agents' | 'partner-runtime'

export interface Resource {
  id: string
  title: string
  category: string
  url: string
  description: string
}

export interface Integration {
  id: IntegrationId
  name: string
  short: string
  icon: IconName
  description: string
  why: string
  capability: string
  kind: 'aws' | 'architecture'
  architecture: string
  consoleUrl?: string
  workspaces: Destination[]
  resourceTypes: string[]
  providers: ExecutionProvider[]
  guidance: { steps: string[]; check: string }
  resources: Resource[]
}

export interface Screen {
  purpose: string
  represents: string
  actions: string
  terms: string
  boundary: string
  services: IntegrationId[]
}

export interface ResourceCatalog {
  schemaVersion: 1
  version: string
  reviewDate: string
  repositoryRevision: string
  repository: string
  references: Record<'architecture' | 'contract' | 'quick' | 'proof' | 'telemetry' | 'coding' | 'runbooks' | 'qualification' | 'context', string>
  integrations: Integration[]
  screens: Partial<Record<Destination, Screen>> & { overview: Screen }
  providerResources: Array<Resource & { provider: ExecutionProvider; architecture: string }>
  maturityDefinitions: { state: string; definition: string }[]
}

export const catalog = data as ResourceCatalog
const byId = new Map(catalog.integrations.map(item => [item.id, item]))
export const getIntegration = (id: IntegrationId) => byId.get(id)!
export const isIntegration = (value: string | undefined): value is IntegrationId =>
  integrationIds.some(id => id === value)

export function isResourceUrl(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false
    if (url.hostname === 'github.com') {
      return /^\/mikegtech\/RUNOPS(?:\/|$)/.test(url.pathname) && !url.search
    }
    if (url.hostname === 'console.aws.amazon.com') {
      return ['','?region=us-east-1'].includes(url.search)
        && /^\/(?:cloudwatch|agent-registry)(?:\/|$)/.test(url.pathname)
    }
    return ['aws.amazon.com', 'docs.aws.amazon.com', 'learn.chatgpt.com', 'code.claude.com', 'opentelemetry.io'].includes(url.hostname) && !url.search
  } catch {
    return false
  }
}

export const catalogFilename = 'runops-resource-catalog-v1.1.json'
export function serializeCatalog() {
  return JSON.stringify(catalog, null, 2) + '\n'
}

export function downloadCatalog() {
  const url = URL.createObjectURL(new Blob([serializeCatalog()], { type: 'application/json' }))
  const download = document.createElement('a')
  download.href = url
  download.download = catalogFilename
  download.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
