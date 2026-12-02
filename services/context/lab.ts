import { createGatewayHandler } from './gateway.js';
import { readPinnedRunbook } from './runbook.js';
import type { RunbookTopic } from './contract.js';

type GatewayDependencies = Parameters<typeof createGatewayHandler>[0];
export type PrivateTrialLease = NonNullable<Awaited<ReturnType<GatewayDependencies['authorizeScope']>>> &
  Pick<GatewayDependencies, 'gatewayId' | 'targetId' | 'targetName'> & { mode: 'single-investigation-lab' };
type PackagedRunbook = {
  approval: NonNullable<Parameters<typeof readPinnedRunbook>[1]>;
  markdown: string;
};
type SourceReads = Pick<GatewayDependencies, 'inspectRegistry' | 'readRuntimeSignals'>;

const leaseRefs = [
  'operatorRef', 'investigationId', 'targetRef', 'privateSessionRef', 'gatewayId', 'targetId', 'targetName',
] as const;
const leaseFieldCount = leaseRefs.length + 3;
const maxLeaseMs = 10 * 60_000;

export function isTrialReference(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

export function isActiveTrialWindow(startsAtMs: number, expiresAtMs: number, now: number): boolean {
  return Number.isSafeInteger(startsAtMs) && Number.isSafeInteger(expiresAtMs) &&
    startsAtMs >= 0 && startsAtMs <= now && now < expiresAtMs && expiresAtMs - startsAtMs <= maxLeaseMs;
}

function loadPrivateTrialLease(serialized: string | undefined): PrivateTrialLease | undefined {
  if (!serialized) return;
  let value: unknown;
  try {
    value = JSON.parse(serialized);
  } catch {
    return;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const lease = value as Record<string, unknown>;
  const { startsAtMs, expiresAtMs } = lease;
  if (lease.mode !== 'single-investigation-lab' || Object.keys(lease).length !== leaseFieldCount ||
      !leaseRefs.every(key => Object.hasOwn(lease, key) && isTrialReference(lease[key])) ||
      typeof startsAtMs !== 'number' || typeof expiresAtMs !== 'number' ||
      !isActiveTrialWindow(startsAtMs, expiresAtMs, Date.now())) {
    return;
  }
  // Count member separators outside strings to catch duplicate fields hidden by JSON.parse.
  const separators = serialized.match(/"(?:[^"\\]|\\.)*"|:/g)?.filter(token => token === ':');
  if (separators?.length !== leaseFieldCount) return;
  return Object.freeze(lease as PrivateTrialLease);
}

const receiptFields = [
  'registryRequestId', 'recordRequestId', 'discoveryRequestId', 'requestId',
  'sourceProbeRequestId', 'sourceProbeStopRequestId', 'sourceCommit', 'sha256',
] as const;

function privateReceiptFields(receipt: unknown) {
  if (!receipt || typeof receipt !== 'object') return {};
  const record = receipt as Record<string, unknown>;
  return Object.fromEntries(receiptFields.flatMap(field => {
    const value = record[field];
    return typeof value === 'string' && /^[A-Za-z0-9_+=-]{1,128}$/.test(value) ? [[field, value]] : [];
  }));
}

export function createPrivateTrialHandler(
  serializedLease: string | undefined,
  runbooks: Readonly<Partial<Record<RunbookTopic, PackagedRunbook>>>,
  writeEvidenceLog: (message: string) => Promise<void>,
  bindSourceReads?: (targetRef: string) => Partial<SourceReads>,
): ReturnType<typeof createGatewayHandler> {
  const lease = loadPrivateTrialLease(serializedLease);
  if (!lease) {
    return async () => { throw new Error('ACCESS_DENIED'); };
  }

  const reads = bindSourceReads?.(lease.targetRef);
  return createGatewayHandler({
    gatewayId: lease.gatewayId,
    targetId: lease.targetId,
    targetName: lease.targetName,
    authorizeScope: async () => lease,
    inspectRegistry: reads?.inspectRegistry ??
      (async () => ({ status: 'unavailable', reason: 'target_unbound' })),
    readRuntimeSignals: reads?.readRuntimeSignals ??
      (async () => ({ status: 'unavailable', reason: 'insufficient_evidence' })),
    readApprovedRunbook: async (_scope, topic) => {
      const runbook = runbooks[topic];
      return readPinnedRunbook(topic, runbook?.approval, runbook?.markdown);
    },
    appendEvidence: async ({
      investigationId, targetRef, operatorRef, privateSessionRef,
      evidence, tool, gatewayRequestId, observation, privateReceipt,
    }) => {
      const projectedObservation = 'topic' in observation
        ? { topic: observation.topic }
        : observation;
      await writeEvidenceLog(JSON.stringify({
        evidenceId: evidence.evidenceId,
        tool,
        source: evidence.source,
        summary: evidence.summary,
        observedAt: evidence.observedAt,
        investigationId,
        targetRef,
        operatorRef,
        privateSessionRef,
        sourceRevision: evidence.sourceRevision,
        gatewayRequestId,
        observation: projectedObservation,
        providerReceipt: privateReceiptFields(privateReceipt),
      }));
    },
  });
}
