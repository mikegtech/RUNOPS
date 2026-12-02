import { createContext, useContext, type ReactNode } from 'react'
import { destinations, type ProductLocation } from '../../src/product/routes'
import { agents, appNames, documents } from './fixtures'
import type { Simulation } from './model'
import { agentById, newSimulation } from './simulation'

export interface DemoContext {
  state: Simulation
  setState(state: Simulation): void
  reset(): void
}

const context = createContext<DemoContext | null>(null)

export function DemoProvider({ children, value }: { children: ReactNode; value: DemoContext }) {
  return <context.Provider value={value}>{children}</context.Provider>
}

export function useDemo() {
  const demo = useContext(context)
  if (!demo) throw new Error('Simulation context missing.')
  return demo
}

export function loadSimulation(scope: string): Simulation {
  try {
    const value = JSON.parse(localStorage.getItem('runops.v1.simulation:' + scope) ?? 'null')
    if (value && Number.isInteger(value.clock) && Array.isArray(value.investigations) && Array.isArray(value.approvals)
      && Array.isArray(value.work) && Array.isArray(value.evidence) && Array.isArray(value.denials)
      && value.statuses && value.effects) return value
  } catch { /* A fresh browser demonstration is available. */ }
  return newSimulation(scope)
}

export function recordName(location: ProductLocation, state: Simulation) {
  const { section, record } = location
  if (!record) return
  switch (section) {
    case 'agents': return agentById(record)?.name
    case 'applications': return appNames.find(name => name === record)
    case 'investigations': return state.investigations.find(row => row.id === record)?.name
    case 'work': return state.work.find(row => row.id === record)?.title
    case 'approvals': return state.approvals.find(row => row.id === record)?.operation
    case 'knowledge': return documents.find(row => row.id === record)?.name
  }
}

export function searchRecords(query: string, state: Simulation) {
  const result: Array<{ name: string; description: string; location: ProductLocation }> = [
    ...agents.map(row => ({ name: row.name, description: row.role, location: { section: 'agents' as const, record: row.id } })),
    ...state.investigations.map(row => ({ name: row.name, description: row.id, location: { section: 'investigations' as const, record: row.id } })),
    ...appNames.map(name => ({ name, description: 'Application', location: { section: 'applications' as const, record: name } })),
    ...state.work.map(row => ({ name: row.title, description: row.id, location: { section: 'work' as const, record: row.id } })),
    ...state.approvals.map(row => ({ name: row.operation, description: row.id, location: { section: 'approvals' as const, record: row.id } })),
    ...documents.map(row => ({ name: row.name, description: row.id, location: { section: 'knowledge' as const, record: row.id } })),
    ...destinations.map(([section, name]) => ({ name, description: 'Workspace destination', location: { section } })),
  ]
  return result.filter(row => [row.name, row.description, row.location.record].some(value => value?.toLowerCase().includes(query.toLowerCase()))).slice(0, 10)
}
