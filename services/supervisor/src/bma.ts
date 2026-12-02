import type { StartInvestigation } from '../../../packages/contracts/src/index.js';
import { eventStream, json, object, signedRequest } from './aws-http.js';
import type { AwsRequest } from './aws-http.js';
import { mantle, region, sessionDefinition, validateScenario } from './bma-config.js';
import type { BmaConfig } from './bma-config.js';
import { collectEvidence, readDecision, readTurn } from './evidence.js';
import type { SupervisorProvider, SupervisorResult } from './supervisor.js';

const sessions = new URL('/openai/v1/agents/sessions', mantle);

export type PrivateReceipt = {
  investigationId: string;
  targetRef: string;
  sessionId: string;
  turnId?: string;
};
export type RecordPrivateReceipt = (receipt: PrivateReceipt) => Promise<void>;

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

  async function turn(sessionId: string, input: StartInvestigation, text: string, previousTurnId?: string) {
    const sessionPath = `${sessions.pathname}/${encodeURIComponent(sessionId)}`;
    const events = new URL(`${sessionPath}/events`, mantle);
    const stream = new URL(events);
    stream.searchParams.set('stream', 'true');
    const signal = AbortSignal.timeout(120_000);
    const reader = eventStream(await request('GET', stream, { headers: { accept: 'text/event-stream' }, signal }));

    let turnId: string | undefined;
    try {
      const acceptance = await request('POST', events, {
        body: { events: [{ type: 'agent.session.input.message', input: [{ role: 'user', content: [{ type: 'input_text', text }] }] }] },
      });
      await acceptance.body?.cancel();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const event = object(json(value.data));
        const id = object(event?.turn)?.id ?? event?.turn_id;
        if (event?.session_id != null && event.session_id !== sessionId) continue;
        if (previousTurnId && id === previousTurnId) continue;
        if (event?.type === 'agent.session.turn.failed' || event?.type === 'agent.session.turn.cancelled') {
          throw new Error('BMA did not complete the turn.');
        }
        if (event?.type === 'agent.session.turn.completed') {
          if (typeof id === 'string' && id) turnId = id;
          break;
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (!turnId) throw new Error('BMA returned no completed turn. Reconcile private session state before retrying.');
    await record({ investigationId: input.investigationId, targetRef: input.targetRef, sessionId, turnId });

    const items: Record<string, unknown>[] = [];
    const itemsUrl = new URL(`${sessionPath}/items?limit=100&order=desc`, mantle);
    let cursor: string | undefined;
    for (let pageNumber = 0; pageNumber < 10; pageNumber += 1) {
      if (cursor) itemsUrl.searchParams.set('after', cursor);
      const response = await request('GET', itemsUrl);
      const page = object(await response.json());
      if (!page || !Array.isArray(page.data)) throw new Error('BMA returned an invalid items page.');
      const pageItems = page.data.map(object);
      items.push(...pageItems.filter((item): item is Record<string, unknown> => item?.turn_id === turnId));
      if (page.has_more === false) return { turnId, items: items.reverse() };
      if (typeof page.last_id !== 'string' || !page.last_id || page.last_id === cursor) break;
      cursor = page.last_id;
    }
    throw new Error('Could not verify all durable items for the completed BMA turn.');
  }

  const provider: SupervisorProvider = {
    async collect(input): Promise<SupervisorResult> {
      const resolved = await turn(await open(input), input, investigationPrompt(input));
      const result = collectEvidence(resolved.items, input, config.tools);
      if (result.unexpectedTool) return { evidence: [] };
      const message = object(json(readTurn(resolved.items)));
      return { evidence: result.evidence, decision: readDecision(message) };
    },
  };
  return { ...provider, open, turn };
}

export function investigationPrompt({ question, investigationId }: StartInvestigation, continuity = false): string {
  return [
    question,
    `Use investigationId ${investigationId} for each evidence tool call.`,
    'Select the relevant read-only tools and gather Registry, runtime signals and runbook evidence.',
    'Return one JSON object with disposition (observe, ask_for_evidence, or propose_quarantine) and evidenceIds (an array of observed IDs).',
    ...(continuity ? ['Include the previously supplied continuity token as continuityToken.'] : []),
  ].join(' ');
}
