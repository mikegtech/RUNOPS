import { randomUUID } from 'node:crypto';
import type { ProbeResult } from './index.ts';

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
  maxInvocations: number;
  /** A confirmed, quarantine-specific provider error for this endpoint, kept in private configuration. */
  quarantineDenial?: { name: string; message: string; httpStatusCode: number };
}) {
  const { runtimeArn, invoke, cleanup, quarantineDenial: configuredDenial } = config;
  const quarantineDenial = configuredDenial && { ...configuredDenial };
  let remaining = config.maxInvocations;
  if (!Number.isSafeInteger(remaining) || remaining < 1) {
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

  return async (requestedArn: string, signal: AbortSignal): Promise<ProbeResult> => {
    if (requestedArn !== runtimeArn || signal.aborted || remaining === 0) {
      return { outcome: 'inconclusive' };
    }
    remaining -= 1;
    const key = { agentRuntimeArn: runtimeArn, qualifier: 'DEFAULT' as const, runtimeSessionId: randomUUID() };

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
      ) return { outcome: 'quarantine_enforced', providerRequestId };
      if (result?.name === 'AccessDeniedException' && result.$metadata?.httpStatusCode === 403) {
        return { outcome: 'inconclusive', providerRequestId };
      }
    }

    try {
      const stopped = await cleanup.stopRuntimeSession({
        ...key, clientToken: key.runtimeSessionId,
      }, { abortSignal: AbortSignal.timeout(10_000) });
      if (healthy && stopped.$metadata?.httpStatusCode === 200 && stopped.runtimeSessionId === key.runtimeSessionId) {
        return { outcome: 'invocation_succeeded', providerRequestId };
      }
    } catch {
      return { outcome: 'inconclusive', providerRequestId };
    }
    return { outcome: 'inconclusive', providerRequestId };
  };
}
