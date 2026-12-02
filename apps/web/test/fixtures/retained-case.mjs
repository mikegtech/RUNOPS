export function createSupervisorCaseReader(load) {
  return async (owner, caseKey, investigationId) => {
    const staged = await load(caseKey)
    if (staged?.ownerSubject !== owner || staged.input.investigationId !== investigationId) return
    return {
      caseKey,
      view: { ...staged.input, status: 'blocked', evidence: [] },
      source: 'retained_live_bma',
      observedAt: '2026-12-02T12:00:00Z',
    }
  }
}
