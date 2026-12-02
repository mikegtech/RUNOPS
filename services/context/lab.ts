import { createGatewayHandler } from './gateway.js';
import { readPinnedRunbook } from './runbook.js';
import type { RunbookTopic } from './contract.js';

type GatewayDependencies = Parameters<typeof createGatewayHandler>[0];
type Binding = NonNullable<Awaited<ReturnType<GatewayDependencies['verifySession']>>> &
  Pick<GatewayDependencies, 'gatewayId' | 'targetId' | 'targetName'>;
type PackagedRunbook = {
  approval: NonNullable<Parameters<typeof readPinnedRunbook>[1]>;
  markdown: string;
};
type SourceReads = Pick<GatewayDependencies, 'inspectRegistry' | 'readRuntimeSignals'>;

export function createPrivateTrialHandler(
  binding: Binding | undefined,
  runbooks: Readonly<Partial<Record<RunbookTopic, PackagedRunbook>>>,
  writeEvidenceLog: (message: string) => Promise<void>,
  reads?: Partial<SourceReads>,
) {
  if (!binding || !binding.gatewayId || !binding.targetId || !binding.targetName ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(binding.investigationId) ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(binding.targetRef)) {
    return async () => { throw new Error('ACCESS_DENIED'); };
  }

  const session = Object.freeze({ ...binding });
  return createGatewayHandler({
    gatewayId: binding.gatewayId,
    targetId: binding.targetId,
    targetName: binding.targetName,
    verifySession: async () => session,
    inspectRegistry: reads?.inspectRegistry ??
      (async () => ({ status: 'unavailable', reason: 'target_unbound' })),
    readRuntimeSignals: reads?.readRuntimeSignals ??
      (async () => ({ status: 'unavailable', reason: 'insufficient_evidence' })),
    readApprovedRunbook: async (_scope, topic) => {
      const runbook = runbooks[topic];
      return readPinnedRunbook(topic, runbook?.approval, runbook?.markdown);
    },
    appendEvidence: async ({ investigationId, targetRef, evidence, tool }) => {
      await writeEvidenceLog(JSON.stringify({
        evidenceId: evidence.evidenceId,
        tool,
        observedAt: evidence.observedAt,
        investigationId,
        targetRef,
        sourceRevision: evidence.sourceRevision,
      }));
    },
  });
}
