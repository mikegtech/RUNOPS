import type { WorkspaceView } from './workspace'

export const scenarios = {
  availability: {
    title: 'Check runtime availability',
    question: 'For the synthetic RUNOPS demo, is the dedicated test runtime available? Summarize the evidence and identify any gaps.',
  },
  signals: {
    title: 'Review runtime signals',
    question: 'For the synthetic RUNOPS demo, what changed in the dedicated test runtime signals? Summarize the evidence and identify any gaps.',
  },
} as const

export type Scenario = keyof typeof scenarios

export function isScenario(value: unknown): value is Scenario {
  return typeof value === 'string' && Object.hasOwn(scenarios, value)
}

export interface InvestigationReservation {
  investigationId: string
  scenario: Scenario
  createdAt: string
}

export type SessionView =
  | { signedIn: false; preview: boolean; hostedSignIn?: boolean }
  | { signedIn: true; preview: boolean; displayName?: string; hosted?: true; learningScope: string; investigations: InvestigationReservation[]; workspace?: WorkspaceView; quickAvailable?: boolean }

export interface QuickEmbed {
  url: string
  fixedAgentId?: string
}
