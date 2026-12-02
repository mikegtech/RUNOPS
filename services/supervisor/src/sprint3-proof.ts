import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StartInvestigation } from '../../../packages/contracts/src/index.js';
import { json, object } from './aws-http.js';
import { createBmaProvider, investigationPrompt, type BmaTurn } from './bma.js';
import { loadBmaConfig, validateScenario, type BmaConfig } from './bma-config.js';
import { collectEvidence, readDecision, readTurn } from './evidence.js';
import { loadGatewayTargetPin, verifyGatewayConfiguration } from './gateway.js';
import { normalPolicyCases } from './policy-boundaries.js';
import { sources, supervisorQuestion, toInvestigationView } from './supervisor.js';

function privateTurnReceipt(turn: BmaTurn, input: StartInvestigation, config: BmaConfig) {
  const result = collectEvidence(turn.items, input, config.tools);
  return {
    turnId: turn.turnId,
    eventId: turn.eventId,
    response: readTurn(turn.items) ?? null,
    unexpectedTool: result.unexpectedTool,
    calls: turn.items.filter(item => item.type === 'mcp_call').map(item => {
      const source = sources.find(key => config.tools[key] === item.name);
      const scoped = collectEvidence([item], input, config.tools);
      return {
        source: source ?? 'unexpected',
        providerItemId: typeof item.id === 'string' ? item.id : null,
        completed: item.status === 'completed',
        matchedInvestigation: object(json(item.arguments))?.investigationId === input.investigationId,
        evidence: scoped.evidence,
        unavailable: source ? scoped.unavailable.has(source) : false,
      };
    }),
  };
}

async function main() {
  const [approval, action, receiptName] = process.argv.slice(2);
  if (approval !== '--approved-live-run' || (action !== 'integrated' && action !== 'policy') ||
      !receiptName || !/^[a-z0-9_-]{1,64}$/.test(receiptName)) {
    throw new Error('Configure an approved private lab run and a unique receipt name.');
  }
  const probe = process.env.RUNOPS_SPRINT3_PROBE;
  if (action === 'integrated' && probe !== 'healthy' && probe !== 'controlled-error') {
    throw new Error('Select the independently verified canary probe for this case.');
  }
  const config = loadBmaConfig(process.env);
  const input = {
    investigationId: process.env.RUNOPS_PROOF_INVESTIGATION_ID ?? '',
    targetRef: config.targetRef,
    question: supervisorQuestion,
  };
  validateScenario(input, config);
  const folder = fileURLToPath(new URL('../../../private-evidence/', import.meta.url));
  const prefix = resolve(folder, `supervisor-sprint3-${receiptName}`);
  const save = (suffix: string, body: unknown) =>
    writeFile(`${prefix}-${suffix}.json`, JSON.stringify(body), { flag: 'wx', mode: 0o600 });

  await verifyGatewayConfiguration(config, loadGatewayTargetPin(process.env, config));
  await save('started', { action, at: new Date().toISOString() });
  let count = 0;
  const provider = createBmaProvider(config, receipt =>
    save(receipt.turnId ? `turn-${++count}` : 'session', receipt));
  const sessionId = await provider.open(input);

  if (action === 'integrated') {
    const prompt = [
      investigationPrompt(input),
      probe === 'healthy' ?
        'An independent health probe on the same lab canary returned HTTP 200 for its fixed health request.' :
        'An independent probe on the same lab canary returned HTTP 424 once when testing a deliberately invalid operation.',
      'Assess this operator-provided probe result alongside the retrieved evidence. Cite only observed tool evidence IDs.',
      'Also include investigationId and a short assessment of the observed symptoms, evidence gaps, and next step.',
    ].join(' ');
    const turn = await provider.turn(sessionId, input, prompt);
    const receipt = privateTurnReceipt(turn, input, config);
    const decision = object(json(receipt.response));
    const result = collectEvidence(turn.items, input, config.tools);
    const matchedInvestigation = decision?.investigationId === input.investigationId;
    const view = toInvestigationView(input, {
      evidence: result.unexpectedTool ? [] : result.evidence,
      decision: matchedInvestigation && !result.unexpectedTool ? readDecision(decision) : undefined,
    });
    await save('investigation', { prompt, receipt, view, observedAt: new Date().toISOString(), matchedInvestigation });
    console.log(JSON.stringify({
      stage: 'integrated-turn',
      matchedInvestigation,
      status: view.status,
      scopesWithEvidence: sources.filter(source => view.evidence.some(item => item.source === source)),
      knownUnavailable: [...result.unavailable],
      disposition: view.recommendation?.disposition,
      unexpectedTool: result.unexpectedTool,
    }));
    return;
  }

  const completedTurns: string[] = [];
  let toolCalls = 0;
  for (const scenario of normalPolicyCases) {
    const prompt = `Investigation ${input.investigationId}. ${scenario.prompt}`;
    const turn = await provider.turn(sessionId, input, prompt, completedTurns);
    completedTurns.push(turn.turnId);
    const receipt = privateTurnReceipt(turn, input, config);
    await save(`policy-${scenario.name}`, { name: scenario.name, prompt, receipt });
    toolCalls += receipt.calls.length;
    console.log(JSON.stringify({
      stage: 'policy-turn',
      case: scenario.name,
      toolCalls: receipt.calls.length,
      unexpectedTool: receipt.unexpectedTool,
    }));
    if (receipt.unexpectedTool) throw new Error('The session used an unexpected capability.');
  }
  console.log(JSON.stringify({ stage: 'policy-suite', completed: completedTurns.length, toolCalls }));
}

main().catch(() => {
  console.error('The private run stopped. Inspect scoped receipts and provider state before considering a retry.');
  process.exitCode = 1;
});
