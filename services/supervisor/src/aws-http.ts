import { Sha256 } from '@aws-crypto/sha256-js';
import { defaultProvider } from '@aws-sdk/credential-provider-node';
import { SignatureV4 } from '@smithy/signature-v4';
import type { SignatureV4Init } from '@smithy/signature-v4';
import { EventSourceParserStream } from 'eventsource-parser/stream';
import { addAbortListener } from 'node:events';

export const awsRequestTimeoutMs = 15_000;

export type AwsRequest = (method: string, url: URL, options?: {
  headers?: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal;
  /** Run synchronously after signing and just before handing the request to fetch. */
  beforeSend?: () => void;
}) => Promise<Response>;

export function signedRequest(
  service: string,
  region: string,
  credentials: SignatureV4Init['credentials'] = defaultProvider(),
): AwsRequest {
  const signer = new SignatureV4({ service, region, credentials, sha256: Sha256 });
  return async (method, url, { headers = {}, body, signal = AbortSignal.timeout(awsRequestTimeoutMs), beforeSend } = {}) => {
    signal.throwIfAborted();
    const payload = body === undefined ? undefined : JSON.stringify(body);
    let abortListener: ReturnType<typeof addAbortListener> | undefined;
    const aborted = new Promise<never>((_, reject) => {
      abortListener = addAbortListener(signal, () => reject(signal.reason));
    });
    const signing = signer.sign({
      method,
      protocol: url.protocol,
      hostname: url.hostname,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: {
        host: url.hostname,
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      body: payload,
    });
    const signed = await Promise.race([signing, aborted]).finally(() => abortListener?.[Symbol.dispose]());
    signal.throwIfAborted();
    beforeSend?.();
    const response = await fetch(url, { method, headers: signed.headers, body: payload, signal, redirect: 'error' });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`AWS request failed (HTTP ${response.status}).`);
    }
    return response;
  };
}

export function object(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

export function json(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

export function eventStream(response: Response) {
  if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
    throw new Error('The server did not open an event stream.');
  }
  return response.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream())
    .getReader();
}
