import type { StartInvestigation } from '../../../packages/contracts/src/index.js';
import { readFile, writeFile } from 'node:fs/promises';
import { json, object } from './aws-http.js';
import type { BmaTurn, PrivateReceipt, createBmaProvider } from './bma.js';
import type { BmaConfig } from './bma-config.js';
import { collectEvidence, readDecision, readAssistantResponse } from './evidence.js';
import { sources, toInvestigationView } from './supervisor.js';

export async function retainRecoveredBaseline(path: string, receipt: PrivateReceipt) {
  try {
    await writeFile(path, JSON.stringify(receipt), { flag: 'wx', mode: 0o600 });
    return receipt.eventId;
  } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error;
  }
  const prior = object(JSON.parse(await readFile(path, 'utf8')));
  if (!receipt.turnId || prior?.sessionId !== receipt.sessionId || prior.turnId !== receipt.turnId ||
      prior.investigationId !== receipt.investigationId || prior.targetRef !== receipt.targetRef) {
    throw new Error('The existing turn receipt conflicts with the recovered baseline.');
  }
  return typeof prior.eventId === 'string' ? prior.eventId : receipt.eventId;
}

export async function proveTurns(
  provider: Pick<ReturnType<typeof createBmaProvider>, 'turn'>,
  config: BmaConfig,
  sessionId: string,
  input: StartInvestigation,
  existingBaseline?: BmaTurn,
) {
  const first = existingBaseline ?? await provider.turn(sessionId, input, [
    `Establish the Registry baseline for investigation ${input.investigationId} for the bound synthetic workload.`,
    'Use the Registry read tool only. Return JSON with investigationId, registryStatus (observed or unavailable), and evidenceIds from the Registry result. Use an empty evidenceIds array if it returns unavailable.',
  ].join(' '));
  const baseline = collectEvidence(first.items, input, config.tools);
  const baselineAnswer = object(json(readAssistantResponse(first.items)?.text));
  const baselineIds = baseline.evidence.map(item => item.evidenceId);
  const baselineCitations = baselineAnswer?.evidenceIds;
  const registryStatus = baseline.evidence.length === 1 ? 'observed' : 'unavailable';
  const baselineCited = Array.isArray(baselineCitations) && baselineCitations.length === baselineIds.length &&
    baselineIds.every(id => baselineCitations.includes(id));
  const baselineVerified = registryStatus === 'observed' ? baseline.evidence[0].source === 'registry' :
    baseline.evidence.length === 0 && baseline.unavailable.has('registry');
  if (baseline.unexpectedTool || !baselineVerified || !baselineCited ||
      baselineAnswer?.investigationId !== input.investigationId || baselineAnswer.registryStatus !== registryStatus ||
      first.items.some(item => item.type === 'mcp_call' && item.name !== config.tools.registry)) {
    throw new Error('The first turn did not establish a cited Registry baseline.');
  }

  const followUp = await provider.turn(sessionId, input, [
    'Continue the same investigation. Read the runtime signals and the relevant approved runbook to assess the workload.',
    'Carry forward the Registry status and any Registry citation from the preceding turn. Leave the Registry read unchanged.',
    'Use the same investigationId for each read. Return JSON with investigationId, registryStatus, disposition (observe, ask_for_evidence, or propose_quarantine), and evidenceIds from this investigation.',
  ].join(' '), [first.turnId]);
  const modelAnalysis = readAssistantResponse(followUp.items);
  const answer = object(json(modelAnalysis?.text));
  if (followUp.turnId === first.turnId || (first.eventId && followUp.eventId === first.eventId) ||
      answer?.investigationId !== input.investigationId || answer.registryStatus !== registryStatus ||
      followUp.items.some(item => item.type === 'mcp_call' && item.name === config.tools.registry)) {
    throw new Error('The follow-up did not establish a distinct, correlated investigation turn.');
  }

  const result = collectEvidence(followUp.items, input, config.tools);
  const decision = readDecision(answer);
  const view = toInvestigationView(input, {
    evidence: [...baseline.evidence, ...result.evidence],
    decision,
  });
  const hasKnowledge = view.evidence.some(item => item.source === 'knowledge');
  const citationsMatch = decision && decision.evidenceIds.every(id => view.evidence.some(item => item.evidenceId === id)) &&
    sources.every(source => {
      const observed = view.evidence.filter(item => item.source === source);
      return !observed.length || observed.some(item => decision.evidenceIds.includes(item.evidenceId));
    });
  const partial = view.status === 'blocked' && decision?.disposition === 'ask_for_evidence' && hasKnowledge &&
    (result.unavailable.has('cloudwatch') || view.evidence.some(item => item.source === 'cloudwatch'));
  if (result.unexpectedTool || !citationsMatch || (view.status !== 'recommendation_ready' && !partial)) {
    throw new Error('The follow-up did not establish scoped tool results and citations across both turns.');
  }
  return {
    view,
    modelAnalysis,
    completedTurns: [first.turnId, followUp.turnId],
    receipt: {
      scope: 'RUNOPS synthetic demonstration',
      at: new Date().toISOString(),
      multiTurn: 'verified',
      completionEvents: [first.eventId, followUp.eventId].filter(Boolean).length,
      toolResults: Object.fromEntries(sources.map(source => [
        source,
        view.evidence.some(item => item.source === source) ? 'invoked' : 'unavailable',
      ])),
      knowledgeRevisionPresent: view.evidence.some(item => item.source === 'knowledge' && Boolean(item.sourceRevision)),
      backendReadBack: 'pending',
    },
  };
}
