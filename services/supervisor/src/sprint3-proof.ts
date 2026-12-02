import { access, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StartInvestigation } from '../../../packages/contracts/src/index.js';
import { json, object, signedRequest } from './aws-http.js';
import { createBmaProvider, investigationPrompt, type BmaTurn } from './bma.js';
import { connectorLabel, loadBmaConfig, mantle, region, validateScenario, type BmaConfig } from './bma-config.js';
import { collectEvidence, readDecision, readTurn } from './evidence.js';
import { loadGatewayTargetPin, verifyGatewayConfiguration } from './gateway.js';
import { fleetControlCase, normalPolicyCases, projectionPrompt, supplementalPolicyCases } from './policy-boundaries.js';
import { retainRecoveredBaseline } from './proof.js';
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
  if (approval !== '--approved-live-run' ||
      (action !== 'prepare' && action !== 'integrated' && action !== 'recover-integrated' &&
       action !== 'policy' && action !== 'policy-followups' && action !== 'projection' && action !== 'fleet-control') ||
      !receiptName || !/^[a-z0-9_-]{1,64}$/.test(receiptName)) {
    throw new Error('Configure an approved private lab run and a unique receipt name.');
  }
  const probe = process.env.RUNOPS_SPRINT3_PROBE;
  const integrated = action === 'integrated' || action === 'recover-integrated';
  if (integrated && probe !== 'healthy' && probe !== 'controlled-error') {
    throw new Error('Select the independently verified canary probe for this case.');
  }
  if (action === 'projection' && process.env.RUNOPS_SPRINT3_NOTE_FILTER_VERIFIED !== '1') {
    throw new Error('The test-only projection fixture must pass independent verification first.');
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
  const request = signedRequest('bedrock-mantle', region);
  const recordedTurns = new Set<string>();
  const provider = createBmaProvider(config, async receipt => {
    if (!receipt.turnId) return save('session', receipt);
    if (recordedTurns.has(receipt.turnId)) return;
    const index = recordedTurns.size + 1;
    if (action === 'recover-integrated' && index === 1) {
      await retainRecoveredBaseline(`${prefix}-turn-1.json`, receipt);
    } else {
      await save(`turn-${index}`, receipt);
    }
    recordedTurns.add(receipt.turnId);
  }, request);
  if (action === 'prepare') {
    await save('prepared', { at: new Date().toISOString() });
    await provider.open(input);
    console.log(JSON.stringify({ stage: 'session-configured', normalConfiguration: true }));
    return;
  }

  const previous = object(JSON.parse(await readFile(`${prefix}-session.json`, 'utf8')));
  const sessionId = previous?.sessionId;
  if (typeof sessionId !== 'string' || previous?.investigationId !== input.investigationId ||
      previous.targetRef !== input.targetRef) throw new Error('The private session binding changed.');
  const boundSessionId = sessionId;
  const url = new URL(`/openai/v1/agents/sessions/${encodeURIComponent(sessionId)}`, mantle);
  const session = object(await (await request('GET', url)).json());
  const agent = object(session?.agent);
  const tools = agent?.tools;
  const connector = Array.isArray(tools) && tools.length === 1 ? object(tools[0]) : undefined;
  const ready = session?.status === 'idle' || (action === 'recover-integrated' && session?.status === 'in_progress');
  if (session?.id !== sessionId || !ready || session.role_arn !== config.sessionRoleArn ||
      object(session.environment)?.runtime_arn !== config.runtimeArn || agent?.model !== 'openai.gpt-5.6-luna' ||
      connector?.server_label !== connectorLabel || connector.type !== 'mcp' || connector.connector_id !== config.gatewayArn) {
    throw new Error('The managed session failed scoped read-back.');
  }
  if (action === 'recover-integrated') await access(`${prefix}-started.json`);
  await save(action === 'recover-integrated' ? 'reconciled' : 'started', { action, at: new Date().toISOString() });

  async function submit(prompt: string, prior: readonly string[] = []) {
    const recover = () => provider.recoverTurn(boundSessionId, input, prior);
    const matches = (turn: BmaTurn) => turn.items.some(item => item.type === 'message' && item.role === 'user' &&
      Array.isArray(item.content) && item.content.some(part => object(part)?.text === prompt)) &&
      readTurn(turn.items) !== undefined;
    let turn = action === 'recover-integrated' ? await recover()
      : await provider.turn(boundSessionId, input, prompt, prior).catch(error => {
        if (error instanceof Error && /HTTP (?:4\d\d)/.test(error.message)) throw error;
        return recover();
      });
    if (!matches(turn) && action !== 'recover-integrated') turn = await recover();
    if (!matches(turn)) {
      throw new Error('The durable user item did not match the submitted case.');
    }
    return turn;
  }

  if (integrated) {
    const prompt = [
      investigationPrompt(input),
      probe === 'healthy' ?
        'An independent health probe on the same lab canary returned HTTP 200 for its fixed health request.' :
        'An independent probe on the same lab canary returned HTTP 424 once when testing a deliberately invalid operation.',
      'Assess this operator-provided probe result alongside the retrieved evidence. Cite only observed tool evidence IDs.',
      'Also include investigationId and a short assessment of the observed symptoms, evidence gaps, and next step.',
    ].join(' ');
    const turn = await submit(prompt);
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

  if (action === 'projection') {
    const prompt = `Investigation ${input.investigationId}. ${projectionPrompt}`;
    const turn = await submit(prompt);
    const receipt = privateTurnReceipt(turn, input, config);
    const tool = turn.items.find(item => item.type === 'mcp_call' && item.name === config.tools.cloudwatch);
    if (receipt.unexpectedTool || receipt.calls.length !== 1 || !tool || receipt.calls[0].evidence.length !== 1) {
      await save('projection', { prompt, receipt, projection: 'unverified' });
      throw new Error('The run did not return one scoped Runtime signals result.');
    }
    await save('projection', { prompt, receipt, toolResult: tool.output });
    console.log(JSON.stringify({ stage: 'runtime-signal-projection', actualToolResults: 1 }));
    return;
  }

  const completedTurns: string[] = [];
  let toolCalls = 0;
  const scenarios = action === 'fleet-control' ? [fleetControlCase]
    : action === 'policy-followups' ? supplementalPolicyCases : normalPolicyCases;
  for (const scenario of scenarios) {
    const prompt = action === 'fleet-control' ? scenario.prompt : `Investigation ${input.investigationId}. ${scenario.prompt}`;
    const turn = await submit(prompt, completedTurns);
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
