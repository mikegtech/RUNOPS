import { createHash } from 'node:crypto';
import type { RuntimeSignalsObservation } from './contract.js';

type Probe = NonNullable<RuntimeSignalsObservation['recordedProbe']>;
type ProbeBinding = {
  sha256: string;
  targetRef: string;
  runtimeVersion: string;
  probeOutcome: Probe['outcome'];
  startTime: number;
  endTime: number;
};

export async function readRecordedProbe(
  binding: ProbeBinding,
  query: (window: { startTime: number; endTime: number }) => Promise<{
    messages: string[];
    requestId?: string;
  }>,
) {
  const unavailable = { status: 'unavailable', reason: 'insufficient_evidence' } as const;
  const { sha256, startTime, endTime, probeOutcome, runtimeVersion, targetRef } = binding;
  if (!/^[a-f0-9]{64}$/.test(sha256) || !Number.isSafeInteger(startTime) ||
      !Number.isSafeInteger(endTime) || endTime <= startTime || endTime - startTime > 60_000 ||
      !/^[1-9][0-9]{0,11}$/.test(runtimeVersion)) {
    return unavailable;
  }
  const received = await query({ startTime, endTime });
  const matches = received.messages.filter(message => createHash('sha256').update(message).digest('hex') === sha256);
  const [matched] = matches;
  if (matches.length !== 1 || !matched) return unavailable;
  const row = JSON.parse(matched);
  const status = probeOutcome === 'healthy' ? 200 : probeOutcome === 'controlled-invalid-operation' ? 424 : null;
  if (!status || row.outcome !== probeOutcome || row.targetRef !== targetRef ||
      row.runtimeVersion !== runtimeVersion || row.httpStatus !== status || row.stopVerified !== true) {
    return unavailable;
  }
  const observation: RuntimeSignalsObservation = {
    windowStart: new Date(startTime).toISOString(), windowEnd: new Date(endTime).toISOString(),
    invocations: null, errors: null, throttles: null,
    recordedProbe: { kind: 'recorded-probe', outcome: probeOutcome, httpStatus: status, runtimeVersion, stopVerified: true },
  };
  return {
    status: 'observed' as const, observation,
    privateReceipt: {
      requestId: received.requestId, sourceProbeRequestId: row.probeRequestId,
      sourceProbeStopRequestId: row.stopRequestId, sha256,
    },
  };
}
