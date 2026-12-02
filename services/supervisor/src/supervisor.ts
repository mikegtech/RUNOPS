import type {
  EvidenceRef,
  EvidenceSource,
  InvestigationView,
  StartInvestigation,
  SupervisorRecommendation,
} from '../../../packages/contracts/src/index.js';

export const sources = ['registry', 'cloudwatch', 'knowledge'] as const satisfies readonly EvidenceSource[];

export const supervisorQuestion = 'What does the current evidence indicate for the RUNOPS demonstration workload?';

type Decision = Pick<SupervisorRecommendation, 'disposition' | 'evidenceIds'>;

export interface NormalizedSupervisorRecommendation extends SupervisorRecommendation {
  explanationOrigin: 'runops_normalized';
}

export interface NormalizedInvestigationView extends InvestigationView {
  recommendation: NormalizedSupervisorRecommendation;
}

export interface SupervisorResult {
  evidence: EvidenceRef[];
  decision?: Decision;
}

export interface SupervisorProvider {
  collect(input: StartInvestigation): Promise<SupervisorResult>;
}

const explanations: Record<Decision['disposition'], string> = {
  observe: 'Continue observing the workload and review the cited evidence.',
  ask_for_evidence: 'Gather more evidence before recommending an operational response.',
  propose_quarantine: 'Review the cited evidence and decide whether to request a quarantine approval.',
};

export function toInvestigationView(
  { investigationId, targetRef }: StartInvestigation,
  { evidence, decision }: SupervisorResult,
): NormalizedInvestigationView {
  const missing = sources.filter(source => !evidence.some(item => item.source === source));
  const citedEvidence = evidence.filter(item => decision?.evidenceIds.includes(item.evidenceId));
  const everySourceCited = sources.every(source => citedEvidence.some(item => item.source === source));
  const everyCitationResolved = decision?.evidenceIds.every(id => citedEvidence.some(item => item.evidenceId === id));

  if (missing.length > 0 || !decision || !everySourceCited || !everyCitationResolved) {
    return {
      investigationId,
      targetRef,
      status: 'blocked',
      evidence,
      recommendation: {
        investigationId,
        disposition: 'ask_for_evidence',
        explanationOrigin: 'runops_normalized',
        explanation: missing.length ? `Evidence unavailable from ${missing.join(', ')}.` : 'A recommendation with verified citations is unavailable.',
        evidenceIds: evidence.map(item => item.evidenceId),
      },
    };
  }

  return {
    investigationId,
    targetRef,
    status: 'recommendation_ready',
    evidence,
    recommendation: {
      investigationId,
      disposition: decision.disposition,
      explanationOrigin: 'runops_normalized',
      explanation: explanations[decision.disposition],
      evidenceIds: citedEvidence.map(item => item.evidenceId),
    },
  };
}

export function createSupervisor(provider: SupervisorProvider) {
  return {
    async investigate(input: StartInvestigation): Promise<NormalizedInvestigationView> {
      let result: SupervisorResult;
      try {
        result = await provider.collect(input);
      } catch {
        result = { evidence: [] };
      }
      return toInvestigationView(input, result);
    },
  };
}
