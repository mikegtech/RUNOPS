import { randomUUID } from 'node:crypto';
import type { StartInvestigation } from '../../../packages/contracts/src/index.js';
import { json, object } from './aws-http.js';
import { investigationPrompt } from './bma.js';
import type { createBmaProvider } from './bma.js';
import type { BmaConfig } from './bma-config.js';
import { collectEvidence, readDecision, readTurn } from './evidence.js';
import { sources, toInvestigationView } from './supervisor.js';

export async function proveTurns(
  provider: Pick<ReturnType<typeof createBmaProvider>, 'turn'>,
  config: BmaConfig,
  sessionId: string,
  input: StartInvestigation,
) {
  const token = `continuity-${randomUUID()}`;
  const first = await provider.turn(sessionId, input, `Remember ${token} for the next turn. Reply only READY. Use no tools.`);
  const firstTools = collectEvidence(first.items, input, config.tools);
  if (readTurn(first.items)?.trim() !== 'READY' || firstTools.unexpectedTool ||
      first.items.some(item => item.type === 'mcp_call')) {
    throw new Error('The preparatory turn did not acknowledge the continuity request.');
  }

  const followUp = await provider.turn(sessionId, input, investigationPrompt(input, true), first.turnId);
  const answer = object(json(readTurn(followUp.items)));
  if (followUp.turnId === first.turnId || answer?.continuityToken !== token) {
    throw new Error('The follow-up did not establish multi-turn continuity.');
  }

  const result = collectEvidence(followUp.items, input, config.tools);
  const view = toInvestigationView(input, { evidence: result.evidence, decision: readDecision(answer) });
  if (result.unexpectedTool || view.status !== 'recommendation_ready') {
    throw new Error('The follow-up did not establish three successful, scoped tool results with valid citations.');
  }
  return {
    view,
    receipt: {
      scope: 'RUNOPS synthetic demonstration',
      at: new Date().toISOString(),
      multiTurn: 'verified',
      toolResults: Object.fromEntries(sources.map(source => [source, 'invoked'])),
      knowledgeRevisionPresent: view.evidence.some(item => item.source === 'knowledge' && Boolean(item.sourceRevision)),
      backendReadBack: 'pending',
    },
  };
}
