import { catalog, getIntegration, isIntegration, type ExecutionProvider, type IntegrationId } from './catalog'
import { destinationName, type ProductLocation, type ProductMode } from '../routes'

export const metrics = {
  'execution-success': 'Execution success', 'session-activity': 'Session activity', 'error-rate': 'Error rate',
  'p95-latency': 'P95 latency', 'token-usage': 'Token usage', 'tool-invocations': 'Tool invocations',
  'evaluation-outcomes': 'Evaluation outcomes',
} as const
export type ObservabilityMetric = keyof typeof metrics

export interface HelpRecord {
  provider?: ExecutionProvider
  type: 'managed-agent' | 'runtime-agent' | 'engineering-session' | 'agent' | 'investigation'
  source?: 'AWS Registry' | 'Application session'
}

export interface HelpContext {
  mode: ProductMode
  workspace: string
  environment: string
  location: ProductLocation
  recordName?: string
  record?: HelpRecord
  metric?: ObservabilityMetric
  integration?: IntegrationId
}

export function contextLabel(context: HelpContext) {
  const { location, integration, metric, recordName } = context
  const base = location.section === 'agents' ? 'Agent Fleet' : destinationName(location.section)
  if (integration && isIntegration(integration)) return base + ' / ' + getIntegration(integration).name
  if (location.section === 'observability' && metric) return base + ' / ' + metrics[metric]
  return recordName ? base + ' / ' + recordName : base
}

export function resolveResources({ location, record, metric, integration }: HelpContext) {
  const screen = catalog.screens[location.section] ?? catalog.screens.overview
  let integrations = screen.services
  if (isIntegration(integration)) integrations = [integration]
  else if (location.section === 'observability' && metric === 'token-usage') integrations = ['coding', 'omni']
  else if (location.section === 'agents' && record) {
    if (record.provider === 'bedrock-managed-agents' && record.type === 'managed-agent') integrations = ['bma', 'runtime', 'gateway']
    else if (record.provider === 'agentcore-runtime' && record.type === 'runtime-agent') integrations = ['runtime', 'registry', 'gateway']
    else if ((record.provider === 'openai-codex' || record.provider === 'claude-code') && record.type === 'engineering-session') integrations = ['coding']
    else if (record.type === 'agent') integrations = ['identity', 'gateway']
  }
  const providers = location.section === 'agents' ? catalog.providerResources.filter(resource =>
    !location.record || (record?.type === 'engineering-session' && resource.provider === record.provider)) : []
  return { screen, integrations, providers }
}

export function threadKey(context: HelpContext, integration?: IntegrationId) {
  return JSON.stringify([context.mode, context.workspace, context.environment, context.location.section,
    context.location.record, context.metric, integration ?? context.integration])
}
