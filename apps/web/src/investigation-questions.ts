export const investigationQuestions = {
  happened: 'What happened?',
  missing: 'What evidence is missing?',
  review: 'What should I review next?',
} as const

export type InvestigationQuestion = keyof typeof investigationQuestions

export function isInvestigationQuestion(value: unknown): value is InvestigationQuestion {
  return typeof value === 'string' && Object.hasOwn(investigationQuestions, value)
}
