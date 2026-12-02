import type {
  EvidenceRef, ManagedInvestigationRequest, ManagedInvestigationRunner, StartInvestigation,
} from '../../../packages/contracts/src/index.js';
import { setTimeout } from 'node:timers/promises';
import { awsRequestTimeoutMs, eventStream, json, object, signedRequest } from './aws-http.js';
import type { AwsRequest } from './aws-http.js';
import { mantle, region, sessionDefinition, validateScenario } from './bma-config.js';
import type { BmaConfig } from './bma-config.js';
import { collectEvidence, readDecision, readAssistantResponse } from './evidence.js';
import { toInvestigationView } from './supervisor.js';
import type { SupervisorProvider, SupervisorResult } from './supervisor.js';

const sessions = new URL('/openai/v1/agents/sessions', mantle);
const maxContextLeaseMs = 10 * 60_000;

export type PrivateReceipt = {
  investigationId: string;
  targetRef: string;
  sessionId: string;
  turnId?: string;
  eventId?: string;
};
export type RecordPrivateReceipt = (receipt: PrivateReceipt) => Promise<void>;

export interface BmaTurn {
  turnId: string;
  eventId?: string;
  items: Record<string, unknown>[];
}

export class BmaTurnUnresolvedError extends Error {
  constructor(readonly dispatch: 'possibly_accepted' | 'accepted', cause: unknown) {
    super('Reconcile the private BMA session before considering another dispatch.', { cause });
    this.name = 'BmaTurnUnresolvedError';
  }
}

function remainingLeaseMs(expiresAtMs: number): number {
  const remaining = expiresAtMs - Date.now();
  if (remaining <= 0) throw new Error('The Context lease expired.');
  return remaining;
}

function leaseTransport(request: AwsRequest, expiresAtMs: number) {
  const deadline = AbortSignal.timeout(remainingLeaseMs(expiresAtMs));
  const checkDeadline = () => {
    remainingLeaseMs(expiresAtMs);
    deadline.throwIfAborted();
  };
  const send: AwsRequest = (method, url, options = {}) => {
    checkDeadline();
    const signal = AbortSignal.any([deadline, options.signal ?? AbortSignal.timeout(awsRequestTimeoutMs)]);
    return request(method, url, {
      ...options,
      signal,
      beforeSend() {
        checkDeadline();
        signal.throwIfAborted();
        options.beforeSend?.();
      },
    });
  };
  return { send, checkDeadline, deadline };
}

export function createBmaProvider(
  config: BmaConfig,
  record: RecordPrivateReceipt,
  request: AwsRequest = signedRequest('bedrock-mantle', region),
) {
  async function open(input: StartInvestigation): Promise<string> {
    validateScenario(input, config);
    const response = await request('POST', sessions, { body: sessionDefinition(config) });
    const session = object(await response.json());
    if (typeof session?.id !== 'string' || !session.id) throw new Error('BMA returned no session ID.');
    await record({ investigationId: input.investigationId, targetRef: input.targetRef, sessionId: session.id });
    if (session.status === 'failed') throw new Error('BMA failed to initialize the session.');
    return session.id;
  }

  function sessionResource(sessionId: string) {
    return `${sessions.pathname}/${encodeURIComponent(sessionId)}`;
  }

  async function readItems(sessionId: string, send = request) {
    const items: Record<string, unknown>[] = [];
    const itemsUrl = new URL(`${sessionResource(sessionId)}/items?limit=100&order=desc`, mantle);
    let cursor: string | undefined;
    for (let pageNumber = 0; pageNumber < 10; pageNumber += 1) {
      if (cursor) itemsUrl.searchParams.set('after', cursor);
      const page = object(await (await send('GET', itemsUrl)).json());
      if (!page || !Array.isArray(page.data)) throw new Error('BMA returned an invalid items page.');
      for (const entry of page.data) {
        const item = object(entry);
        if (item) items.push(item);
      }
      if (page.has_more === false) return items.reverse();
      if (typeof page.last_id !== 'string' || !page.last_id || page.last_id === cursor) break;
      cursor = page.last_id;
    }
    throw new Error('Could not verify all durable items for the completed BMA turn.');
  }

  async function recoverTurn(
    sessionId: string,
    input: StartInvestigation,
    previousTurnIds: readonly string[] = [],
    transport?: ReturnType<typeof leaseTransport>,
  ): Promise<BmaTurn> {
    const send = transport?.send ?? request;
    const sessionUrl = new URL(sessionResource(sessionId), mantle);
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const session = object(await (await send('GET', sessionUrl)).json());
      if (session?.id !== sessionId || session.status === 'failed') break;
      if (session.status === 'idle') {
        const items = (await readItems(sessionId, send)).filter(item =>
          typeof item.turn_id === 'string' && !previousTurnIds.includes(item.turn_id));
        const final = items.findLast(item => item.type === 'message' && item.role === 'assistant' && item.phase === 'final_answer');
        if (typeof final?.turn_id === 'string' && items.every(item => item.turn_id === final.turn_id)) {
          await record({ investigationId: input.investigationId, targetRef: input.targetRef, sessionId, turnId: final.turn_id });
          return { turnId: final.turn_id, items };
        }
      }
      await setTimeout(1_000, undefined, { signal: transport?.deadline });
    }
    throw new Error('BMA did not expose one new completed turn. Reconcile the private session before retrying.');
  }

  async function turn(
    sessionId: string,
    input: StartInvestigation,
    text: string,
    previousTurnIds: readonly string[] = [],
    expiresAtMs?: number,
  ): Promise<BmaTurn> {
    const transport = expiresAtMs === undefined ? undefined : leaseTransport(request, expiresAtMs);
    const send = transport?.send ?? request;
    const sessionPath = sessionResource(sessionId);
    const events = new URL(`${sessionPath}/events`, mantle);
    const stream = new URL(events);
    stream.searchParams.set('stream', 'true');
    const signal = AbortSignal.timeout(120_000);
    const reader = eventStream(await send('GET', stream, { headers: { accept: 'text/event-stream' }, signal }));

    let turnId: string | undefined;
    let eventId: string | undefined;
    let handedOff = false;
    let accepted = false;
    let terminalFailure = false;
    try {
      transport?.checkDeadline();
      const acceptance = await send('POST', events, {
        body: { events: [{ type: 'agent.session.input.message', input: [{ role: 'user', content: [{ type: 'input_text', text }] }] }] },
        beforeSend() { handedOff = true; },
      });
      accepted = true;
      await acceptance.body?.cancel();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const event = object(json(value.data));
        const id = object(event?.turn)?.id ?? event?.turn_id;
        if (event?.session_id != null && event.session_id !== sessionId) continue;
        if (typeof id === 'string' && previousTurnIds.includes(id)) continue;
        if (event?.type === 'agent.session.turn.failed' || event?.type === 'agent.session.turn.cancelled') {
          terminalFailure = true;
          throw new Error('BMA did not complete the turn.');
        }
        if (event?.type === 'agent.session.turn.completed') {
          if (typeof id === 'string' && id) turnId = id;
          const completionEventId = event.event_id ?? value.id;
          if (typeof completionEventId === 'string' && completionEventId) eventId = completionEventId;
          break;
        }
      }
    } catch (error) {
      if (!accepted) {
        if (transport && handedOff) throw new BmaTurnUnresolvedError('possibly_accepted', error);
        throw error;
      }
      if (terminalFailure) throw error;
    } finally {
      await reader.cancel().catch(() => {});
    }
    try {
      if (!turnId) return await recoverTurn(sessionId, input, previousTurnIds, transport);
      await record({ investigationId: input.investigationId, targetRef: input.targetRef, sessionId, turnId, eventId });
      return { turnId, eventId, items: (await readItems(sessionId, send)).filter(item => item.turn_id === turnId) };
    } catch (error) {
      if (transport) throw new BmaTurnUnresolvedError('accepted', error);
      throw error;
    }
  }

  async function collectTurn(sessionId: string, input: StartInvestigation, expiresAtMs?: number): Promise<SupervisorResult> {
    validateScenario(input, config);
    const prompt = `${investigationPrompt(input)} Also include investigationId in that JSON object.`;
    const resolved = await turn(sessionId, input, prompt, [], expiresAtMs);
    if (!hasDurablePrompt(resolved.items, prompt)) {
      throw new Error('The durable BMA user item did not match the scoped investigation prompt.');
    }

    const result = collectEvidence(resolved.items, input, config.tools);
    if (result.unexpectedTool) throw new Error('The BMA investigation used an unexpected capability.');
    const decision = object(json(readAssistantResponse(resolved.items)?.text));
    return {
      evidence: result.evidence,
      decision: decision?.investigationId === input.investigationId ? readDecision(decision) : undefined,
    };
  }

  const provider: SupervisorProvider = {
    // Direct collection is for proof. Managed investigations use the verified Context binding.
    async collect(input) {
      return collectTurn(await open(input), input);
    },
  };
  return {
    ...provider,
    open,
    async collectInSession(sessionId: string, input: StartInvestigation, expiresAtMs: number) {
      if (!Number.isSafeInteger(expiresAtMs)) throw new Error('An exact Context lease deadline is required.');
      return collectTurn(sessionId, input, expiresAtMs);
    },
    turn,
    recoverTurn,
  };
}

type BmaSessionScope = ManagedInvestigationRequest & { sessionId: string };

export type BmaContextLease = {
  ownerSubject: string;
  caseKey: string;
  sessionId: string;
  investigationId: string;
  targetRef: string;
  startsAtMs: number;
  expiresAtMs: number;
  close(): Promise<void>;
};

export interface BmaInvestigationDependencies {
  recordPrivateReceipt(request: ManagedInvestigationRequest, receipt: PrivateReceipt): Promise<void>;
  bind(scope: BmaSessionScope): Promise<BmaContextLease>;
  verifyEvidence(scope: BmaSessionScope, evidence: EvidenceRef): Promise<boolean>;
}

export function createBmaInvestigationRunner(
  config: BmaConfig,
  dependencies: BmaInvestigationDependencies,
  awsRequest?: AwsRequest,
): ManagedInvestigationRunner {
  return async request => {
    const { ownerSubject, caseKey, input } = request;
    if (!ownerSubject || !caseKey) throw new Error('The investigator owner and staged case are required.');
    const provider = createBmaProvider(config, receipt => dependencies.recordPrivateReceipt(request, receipt), awsRequest);
    const sessionId = await provider.open(input);
    const scope = { ...request, sessionId };
    const lease = await dependencies.bind(scope);
    let unresolved: BmaTurnUnresolvedError | undefined;
    try {
      const { startsAtMs, expiresAtMs } = lease;
      const now = Date.now();
      if (lease.ownerSubject !== ownerSubject || lease.caseKey !== caseKey || lease.sessionId !== sessionId ||
          lease.investigationId !== input.investigationId || lease.targetRef !== input.targetRef ||
          !Number.isSafeInteger(startsAtMs) || !Number.isSafeInteger(expiresAtMs) ||
          startsAtMs > now || expiresAtMs <= now || expiresAtMs - startsAtMs > maxContextLeaseMs) {
        throw new Error('The verified Context lease must match the fresh session and exact investigation scope.');
      }
      const collected = await provider.collectInSession(sessionId, input, expiresAtMs);
      const evidence: EvidenceRef[] = [];
      for (const candidate of collected.evidence) {
        if (await dependencies.verifyEvidence(scope, candidate)) evidence.push(candidate);
      }
      return toInvestigationView(input, {
        evidence,
        decision: evidence.length === collected.evidence.length ? collected.decision : undefined,
      });
    } catch (error) {
      if (error instanceof BmaTurnUnresolvedError) unresolved = error;
      throw error;
    } finally {
      try {
        await lease.close();
      } catch (error) {
        if (unresolved) {
          throw new BmaTurnUnresolvedError(unresolved.dispatch, new AggregateError([unresolved, error]));
        }
        throw error;
      }
    }
  };
}

export function hasDurablePrompt(items: BmaTurn['items'], prompt: string): boolean {
  const messages = items.filter(item => item.type === 'message' && item.role === 'user');
  const content = messages[0]?.content;
  return messages.length === 1 && Array.isArray(content) && content.length === 1 && object(content[0])?.text === prompt;
}

export function investigationPrompt({ question, investigationId }: StartInvestigation): string {
  return [
    question,
    `Use investigationId ${investigationId} for each evidence tool call.`,
    'Select the relevant read-only tools and gather Registry, runtime signals and runbook evidence.',
    'Return one JSON object with disposition (observe, ask_for_evidence, or propose_quarantine) and evidenceIds (an array of observed IDs).',
  ].join(' ');
}
