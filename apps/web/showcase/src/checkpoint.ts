import { challenges } from './fixtures'
import type { Theme } from '../../src/product/routes'
import type { Simulation } from './model'
import { agentById, approvalActions, newSimulation, runSimulationCommand, type SimulationCommand } from './simulation'

const workspaces = ['Run team', 'Reliability lab'] as const
const environments = ['Production', 'Staging', 'Development'] as const
const scopes = workspaces.flatMap(workspace => environments.map(environment => `${workspace} / ${environment}`))
const prefix = 'demo-v1.'
const maxFragmentLength = 12_000
// A checkpoint contains only preset simulator commands and preferences. Free text never reaches the URL.
export const maxSavedSteps = 128

export interface DemoCheckpoint {
  workspace: typeof workspaces[number]
  environment: typeof environments[number]
  theme: Theme
  commands: Readonly<Record<string, readonly SimulationCommand[]>>
}

const initial: DemoCheckpoint = { workspace: 'Run team', environment: 'Production', theme: 'light', commands: {} }

export function isDemoWorkspace(value: unknown): value is DemoCheckpoint['workspace'] {
  return workspaces.some(workspace => value === workspace)
}

export function isDemoEnvironment(value: unknown): value is DemoCheckpoint['environment'] {
  return environments.some(environment => value === environment)
}

function isCommand(value: unknown): value is SimulationCommand {
  if (!Array.isArray(value)) return false
  const [kind, id, action, investigation] = value
  if (kind === 'clock') return value.length === 1
  if (typeof id !== 'string') return false
  if (kind === 'approval') return value.length === 3 && /^APR-\d{3}$/.test(id) && approvalActions.some(choice => choice === action)
  if (!agentById(id)) return false
  if (kind === 'collect') return value.length === 2
  if (kind === 'deny') return value.length === 3 && Number.isInteger(action) && action >= 0 && action < challenges.length
  return kind === 'proposal' && (action === 'Quarantine agent' || action === 'Reinstate agent')
    && (value.length === 3 || (value.length === 4 && typeof investigation === 'string' && /^INV-\d{3}$/.test(investigation)))
}

export function decodeCheckpoint(fragment: string): DemoCheckpoint {
  if (fragment.length > maxFragmentLength || !fragment.startsWith(prefix)) return initial
  const encoded = fragment.slice(prefix.length)
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return initial
  try {
    const data: unknown = JSON.parse(atob(encoded.replaceAll('-', '+').replaceAll('_', '/')))
    if (!Array.isArray(data) || data.length !== 4) return initial
    const [workspace, environment, theme, entries] = data
    if (!isDemoWorkspace(workspace) || !isDemoEnvironment(environment) || (theme !== 'light' && theme !== 'dark')
      || !Array.isArray(entries) || entries.length > scopes.length) return initial
    const commands: Record<string, readonly SimulationCommand[]> = {}
    let stepCount = 0
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length !== 2) return initial
      const [scope, steps] = entry
      if (!scopes.includes(scope) || Object.hasOwn(commands, scope) || !Array.isArray(steps)
        || (stepCount += steps.length) > maxSavedSteps || !steps.every(isCommand)) return initial
      commands[scope] = steps
    }
    return { workspace, environment, theme, commands }
  } catch { return initial }
}

export function encodeCheckpoint(checkpoint: DemoCheckpoint) {
  const { workspace, environment, theme, commands } = checkpoint
  const entries = scopes.filter(scope => commands[scope]?.length).map(scope => [scope, commands[scope]])
  if (workspace === initial.workspace && environment === initial.environment && theme === initial.theme && !entries.length) return ''
  const payload = btoa(JSON.stringify([workspace, environment, theme, entries]))
  return prefix + payload.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function restoreSimulations(checkpoint: DemoCheckpoint) {
  return Object.fromEntries(Object.entries(checkpoint.commands).map(([scope, steps]) => [scope,
    steps.reduce<Simulation>((state, command) => runSimulationCommand(state, scope, command).state, newSimulation(scope)),
  ]))
}
