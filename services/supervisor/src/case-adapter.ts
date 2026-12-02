import type { InvestigationView, StartInvestigation } from '../../../packages/contracts/src/index.js';
import { supervisorQuestion, toInvestigationView } from './supervisor.js';
import type { NormalizedInvestigationView } from './supervisor.js';

export interface RetainedSupervisorCase {
  ownerSubject: string;
  caseKey: string;
  input: StartInvestigation;
  proof?: {
    observedAt: string;
    independentlyVerified: boolean;
    view: InvestigationView;
  };
}

export type SupervisorCaseEnvelope = {
  caseKey: string;
  view: NormalizedInvestigationView;
} & (
  | { source: 'retained_live_bma'; observedAt: string }
  | { source: 'unavailable'; observedAt: null; unavailableReason: 'proof_unavailable' | 'proof_unverified' }
);

function projectView(input: StartInvestigation, view: InvestigationView): NormalizedInvestigationView {
  const evidence = view.evidence.map(({ evidenceId, source, observedAt, summary, sourceRevision }) => ({
    evidenceId, source, observedAt, summary, ...(sourceRevision === undefined ? {} : { sourceRevision }),
  }));
  const recommendation = view.status === 'recommendation_ready' ? view.recommendation : undefined;
  return toInvestigationView(input, { evidence, decision: recommendation });
}

export function createSupervisorCaseReader(
  findStagedCase: (caseKey: string) => Promise<RetainedSupervisorCase | undefined>,
) {
  return async (ownerSubject: string, caseKey: string, investigationId: string): Promise<SupervisorCaseEnvelope | undefined> => {
    if (!ownerSubject || !/^[a-zA-Z0-9_-]{1,80}$/.test(caseKey)) return;
    const record = await findStagedCase(caseKey);
    if (!record || record.ownerSubject !== ownerSubject || record.caseKey !== caseKey ||
        record.input.investigationId !== investigationId || record.input.question !== supervisorQuestion) return;

    const { proof } = record;
    if (proof?.independentlyVerified === true && Number.isFinite(Date.parse(proof.observedAt)) &&
        proof.view.investigationId === investigationId && proof.view.targetRef === record.input.targetRef &&
        (proof.view.status === 'recommendation_ready' || proof.view.status === 'blocked') &&
        (!proof.view.recommendation || proof.view.recommendation.investigationId === investigationId)) {
      return { caseKey, view: projectView(record.input, proof.view), source: 'retained_live_bma', observedAt: proof.observedAt };
    }

    return {
      caseKey,
      view: toInvestigationView(record.input, { evidence: [] }),
      source: 'unavailable',
      observedAt: null,
      unavailableReason: proof ? 'proof_unverified' : 'proof_unavailable',
    };
  };
}
