import type { EvidenceRef, StartInvestigation } from '../../packages/contracts/src/index.js';

export const contextTools = {
  registry: 'runops_inspect_registry',
  signals: 'runops_read_runtime_signals',
  runbook: 'runops_lookup_runbook',
} as const;

export const runbookTopics = ['runtime-degradation', 'verification-gap'] as const;

export type InvestigationQuery = Pick<StartInvestigation, 'investigationId'>;
export type RunbookTopic = (typeof runbookTopics)[number];

export interface RunbookQuery extends InvestigationQuery {
  topic: RunbookTopic;
}

type InvestigationScope = Pick<StartInvestigation, 'investigationId' | 'targetRef'>;

export type ContextUnavailableReason =
  | 'target_unbound'
  | 'source_unavailable'
  | 'scope_mismatch'
  | 'insufficient_evidence'
  | 'runbook_unapproved';

type ContextResult<Source extends EvidenceRef['source'], Observation> = InvestigationScope & (
  | {
      status: 'observed';
      evidence: EvidenceRef & { source: Source } &
        (Source extends 'knowledge' ? { sourceRevision: string } : unknown);
      observation: Observation;
    }
  | { status: 'unavailable'; reason: ContextUnavailableReason }
);

export type RegistryObservation = {
  provider: 'aws-agent-registry';
  recordType: 'AGENT' | 'MCP' | 'GATEWAY' | 'CUSTOM' | 'SKILL' | 'WEB_BOT' | 'unknown';
  runtime: 'agentcore-runtime' | 'unverified';
  owner: 'bound-account';
  provenance: 'auto-detected-runtime' | 'manual' | 'unverified';
  eligibility: 'eligible' | 'ineligible' | 'unverified';
  quarantineStatus: 'quarantining' | 'quarantined' | 'reinstating' | 'not_reported' | 'unknown';
  discoverability: 'visible' | 'not_returned' | 'unverified';
};

export type RuntimeSignalsObservation = {
  windowStart: string;
  windowEnd: string;
  // Aggregate emitted datapoints from a complete response. Missing metrics stay null.
  invocations: number | null;
  errors: number | null;
  throttles: number | null;
  recordedProbe?: {
    kind: 'recorded-probe';
    outcome: 'healthy' | 'controlled-invalid-operation';
    httpStatus: 200 | 424;
    runtimeVersion: string;
    stopVerified: true;
  };
};

export type RunbookObservation = {
  topic: RunbookTopic;
  title: string;
  steps: readonly string[];
};

export type RegistryResult = ContextResult<'registry', RegistryObservation>;
export type RuntimeSignalsResult = ContextResult<'cloudwatch', RuntimeSignalsObservation>;
export type RunbookResult = ContextResult<'knowledge', RunbookObservation>;
