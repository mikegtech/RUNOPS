import { randomUUID } from 'node:crypto';
import type { ProbePurpose, ProbeResult } from './index.ts';
import type { ProbeEvidence, ProbeStore } from './probe-ledger.ts';

interface RuntimeRequest {
  agentRuntimeArn: string;
  qualifier: 'DEFAULT';
  runtimeSessionId: string;
}

interface Options {
  abortSignal: AbortSignal;
}

interface RuntimeResponse {
  statusCode?: number;
  runtimeSessionId?: string;
  $metadata?: { httpStatusCode?: number; requestId?: string };
}

export interface HealthInvocationClient {
  config: { maxAttempts: () => Promise<number> };
  invokeAgentRuntime(
    input: RuntimeRequest & { payload: Uint8Array; contentType: string; accept: string },
    options: Options,
  ): Promise<RuntimeResponse & { response?: { transformToWebStream(): ReadableStream<Uint8Array> } }>;
}

export interface HealthCleanupClient {
  stopRuntimeSession(input: RuntimeRequest & { clientToken: string }, options: Options): Promise<RuntimeResponse>;
}

interface ProviderError {
  name?: string;
  message?: string;
  $metadata?: { httpStatusCode?: number; requestId?: string };
}

async function parseHealth(stream: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    let size = 0;
    let body = '';
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 1_024) return false;
      body += decoder.decode(chunk.value, { stream: true });
    }
    const value: unknown = JSON.parse(body + decoder.decode());
    return typeof value === 'object' && value !== null && !Array.isArray(value) &&
      Object.keys(value).length === 1 && 'status' in value && value.status === 'ok';
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
  }
}

/** Reuse this probe for baseline and read-back. Supply invocation-only and session-cleanup identities separately. */
export async function bindHealthProbe(config: {
  runtimeArn: string;
  invoke: HealthInvocationClient;
  cleanup: HealthCleanupClient;
  exerciseId: string;
  maxInvocations: number;
  store: ProbeStore;
  /** A confirmed, quarantine-specific provider error for this endpoint, kept in private configuration. */
  quarantineDenial?: { name: string; message: string; httpStatusCode: number };
}) {
  const { runtimeArn, invoke, cleanup, exerciseId, maxInvocations, store, quarantineDenial: configuredDenial } = config;
  const quarantineDenial = configuredDenial && { ...configuredDenial };
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(exerciseId) ||
    !Number.isSafeInteger(maxInvocations) || maxInvocations < 1) {
    throw new Error('Configure the approved invocation budget for this exercise.');
  }
  if (
    !/^arn:aws(?:-[a-z0-9-]+)?:bedrock-agentcore:[a-z0-9-]+:\d{12}:runtime\/[A-Za-z0-9_-]+$/.test(runtimeArn) ||
    Object.is(invoke, cleanup) || await invoke.config.maxAttempts() !== 1
  ) {
    throw new Error('Configure the exact probe Runtime with separate clients and one invocation attempt.');
  }
  if (quarantineDenial && !/\bquarantin(?:e|ed|ing)\b/i.test(quarantineDenial.message)) {
    throw new Error('Configure an explicit provider quarantine denial.');
  }

  return async (
    requestedArn: string,
    signal: AbortSignal,
    purpose: ProbePurpose = { key: 'baseline', expected: 'invocation_succeeded' },
  ): Promise<ProbeResult> => {
    if (requestedArn !== runtimeArn || signal.aborted) return { outcome: 'inconclusive' };
    const key = { agentRuntimeArn: runtimeArn, qualifier: 'DEFAULT' as const, runtimeSessionId: randomUUID() };
    const claim = await store.reserve({ exerciseId, runtimeArn, maxInvocations }, purpose, key.runtimeSessionId);
    if (claim.state === 'observed') return claim.result;
    if (claim.state !== 'reserved') return { outcome: 'inconclusive' };

    async function finish(evidence: ProbeEvidence): Promise<ProbeResult> {
      await store.complete(key.runtimeSessionId, evidence);
      return { outcome: evidence.outcome, providerRequestId: evidence.providerRequestId };
    }

    if (signal.aborted) return finish({ outcome: 'inconclusive', cleanup: 'not-needed' });
    let providerRequestId: string | undefined;
    let healthy = false;
    try {
      const output = await invoke.invokeAgentRuntime({
        ...key,
        payload: new TextEncoder().encode('{"op":"health"}'),
        contentType: 'application/json',
        accept: 'application/json',
      }, { abortSignal: signal });
      providerRequestId = output.$metadata?.requestId;
      const stream = output.response?.transformToWebStream();
      if (stream) {
        healthy = await parseHealth(stream, signal) && output.statusCode === 200 &&
          output.$metadata?.httpStatusCode === 200 && output.runtimeSessionId === key.runtimeSessionId;
      }
    } catch (error) {
      const result = error as ProviderError | null;
      providerRequestId ??= result?.$metadata?.requestId;
      if (
        quarantineDenial && result?.name === quarantineDenial.name && result.message === quarantineDenial.message &&
        result.$metadata?.httpStatusCode === quarantineDenial.httpStatusCode
      ) return finish({ outcome: 'quarantine_enforced', providerRequestId, cleanup: 'not-needed' });
      if (result?.name === 'AccessDeniedException' && result.$metadata?.httpStatusCode === 403) {
        return finish({ outcome: 'inconclusive', providerRequestId, cleanup: 'not-needed' });
      }
    }

    let stopped;
    try {
      stopped = await cleanup.stopRuntimeSession({
        ...key, clientToken: key.runtimeSessionId,
      }, { abortSignal: AbortSignal.timeout(10_000) });
    } catch (error) {
      return finish({
        outcome: 'inconclusive', providerRequestId, cleanup: 'unverified',
        cleanupRequestId: (error as ProviderError | null)?.$metadata?.requestId,
      });
    }
    const clean = stopped.$metadata?.httpStatusCode === 200 && stopped.runtimeSessionId === key.runtimeSessionId;
    return finish({
      outcome: healthy && clean ? 'invocation_succeeded' : 'inconclusive',
      providerRequestId, cleanup: clean ? 'stopped' : 'unverified',
      cleanupRequestId: stopped.$metadata?.requestId,
    });
  };
}
