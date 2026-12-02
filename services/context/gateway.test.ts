import { deepStrictEqual, rejects, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { contextTools } from './contract.js';
import type { RegistryObservation } from './contract.js';
import { createGatewayHandler, gatewayToolDefinitions } from './gateway.js';

type Dependencies = Parameters<typeof createGatewayHandler>[0];
type EvidenceEntry = Parameters<Dependencies['appendEvidence']>[0];

const scope = { investigationId: 'synthetic-investigation', targetRef: 'synthetic-target' };
const privateReceipt = { receipt: 'private-fixture' };
const registry: RegistryObservation = {
  provider: 'aws-agent-registry',
  owner: 'bound-account',
  recordType: 'AGENT',
  runtime: 'agentcore-runtime',
  provenance: 'auto-detected-runtime',
  discoverability: 'visible',
  quarantineStatus: 'not_reported',
  eligibility: 'eligible',
};

function fixture(overrides: Partial<Dependencies> = {}) {
  const ledger: EvidenceEntry[] = [];
  const calls: string[] = [];
  const dependencies: Dependencies = {
    gatewayId: 'synthetic-gateway',
    targetId: 'synthetic-gateway-target',
    targetName: 'context',
    authorizeScope: async () => ({
      ...scope, startsAtMs: Date.now(), expiresAtMs: Date.now() + 30_000,
      operatorRef: 'private-operator-fixture', privateSessionRef: 'private-session-fixture',
    }),
    inspectRegistry: async () => {
      calls.push('registry');
      const observation = { ...registry, rawProviderField: 'private-registry-fixture' };
      return { status: 'observed', observation, privateReceipt };
    },
    readRuntimeSignals: async () => {
      calls.push('signals');
      return { status: 'unavailable', reason: 'insufficient_evidence' };
    },
    readApprovedRunbook: async (_scope, topic) => {
      calls.push('knowledge');
      return {
        status: 'observed',
        observation: {
          topic, title: 'Approved synthetic fixture', steps: ['Request a scoped read.'],
          sourceRevision: 'verification-gap-r1',
        },
        privateReceipt: { reviewedSource: 'private-pinned-source-fixture' },
      };
    },
    appendEvidence: async entry => { ledger.push(entry); },
    ...overrides,
  };
  const handler = createGatewayHandler(dependencies);
  function context(tool: string, gatewayId = dependencies.gatewayId) {
    return { clientContext: { custom: {
      bedrockAgentCoreGatewayId: gatewayId,
      bedrockAgentCoreTargetId: dependencies.targetId,
      bedrockAgentCoreToolName: tool,
      bedrockAgentCoreAwsRequestId: 'private-gateway-request-fixture',
    } } };
  }
  return { handler, context, calls, ledger };
}

test('lists only the three scoped tools and their required arguments', () => {
  deepStrictEqual(gatewayToolDefinitions.map(tool => [tool.name, tool.inputSchema.required]), [
    [contextTools.registry, ['investigationId']],
    [contextTools.signals, ['investigationId']],
    [contextTools.runbook, ['investigationId', 'topic']],
  ]);
});

test('rejects unrelated investigations, targets, Gateways and tool arguments before source reads', async () => {
  const { handler, context, calls, ledger } = fixture();
  const tool = `context___${contextTools.registry}`;
  const args = { investigationId: scope.investigationId };
  for (const [input, invocation] of [
    [{ investigationId: 'alternate-investigation' }, context(tool)],
    [{ ...args, targetRef: 'alternate-target' }, context(tool)],
    [{ ...args, operatorRef: 'alternate-operator' }, context(tool)],
    [{ ...args, privateSessionRef: 'alternate-session' }, context(tool)],
    [args, context(tool, 'unapproved-gateway')],
    [args, context(`unapproved-target___${contextTools.registry}`)],
    [args, context('context___unknown_tool')],
    [args, { clientContext: { custom: {
      ...context(tool).clientContext.custom, bedrockAgentCoreTargetId: 'other-target-id',
    } } }],
  ] as const) {
    await rejects(handler(input, invocation), { message: 'ACCESS_DENIED' });
  }
  deepStrictEqual(calls, []);
  deepStrictEqual(ledger, []);
});

test('denies an expired binding and an authorization failure before any provider read', async () => {
  const tool = `context___${contextTools.registry}`;
  for (const authorizeScope of [
    async () => ({
      ...scope, startsAtMs: Date.now() - 10_000, expiresAtMs: Date.now() - 1,
      operatorRef: 'private-operator-fixture', privateSessionRef: 'private-expired',
    }),
    async () => { throw new Error('private configuration details'); },
  ]) {
    const { handler, context, calls, ledger } = fixture({ authorizeScope });
    await rejects(handler({ investigationId: scope.investigationId }, context(tool)), {
      message: 'ACCESS_DENIED',
    });
    deepStrictEqual(calls, []);
    deepStrictEqual(ledger, []);
  }
});

test('returns a sanitized Registry result after writing its correlated private ledger entry', async () => {
  const { handler, context, calls, ledger } = fixture();
  const result = await handler({ investigationId: scope.investigationId },
    context(`context___${contextTools.registry}`));
  strictEqual(result.status, 'observed');
  if (result.status !== 'observed') return;
  deepStrictEqual(result, { ...scope, status: 'observed', evidence: result.evidence, observation: registry });
  strictEqual(result.evidence.source, 'registry');
  deepStrictEqual(calls, ['registry']);
  deepStrictEqual(ledger, [{
    ...scope, evidence: result.evidence, observation: registry, tool: contextTools.registry,
    privateReceipt, gatewayRequestId: 'private-gateway-request-fixture',
    operatorRef: 'private-operator-fixture', privateSessionRef: 'private-session-fixture',
  }]);
});

test('returns no evidence ID when telemetry is unavailable or ledger persistence fails', async () => {
  const { handler, context, calls } = fixture({
    appendEvidence: async () => { throw new Error('private-ledger-failure'); },
  });
  const args = { investigationId: scope.investigationId };
  deepStrictEqual(await handler(args, context(`context___${contextTools.signals}`)), {
    ...scope, status: 'unavailable', reason: 'insufficient_evidence',
  });
  deepStrictEqual(await handler(args, context(`context___${contextTools.registry}`)), {
    ...scope, status: 'unavailable', reason: 'source_unavailable',
  });
  deepStrictEqual(calls, ['signals', 'registry']);
});

test('returns the approved runbook revision and rejects an inconsistent revision', async () => {
  const { handler, context, calls, ledger } = fixture();
  const tool = `context___${contextTools.runbook}`;
  const args = { investigationId: scope.investigationId };
  const result = await handler({ ...args, topic: 'verification-gap' }, context(tool));
  strictEqual(result.status, 'observed');
  if (result.status !== 'observed') return;
  strictEqual(result.evidence.sourceRevision, 'verification-gap-r1');
  deepStrictEqual(result.observation, {
    topic: 'verification-gap', title: 'Approved synthetic fixture', steps: ['Request a scoped read.'],
  });
  deepStrictEqual(await handler({ ...args, topic: 'runtime-degradation' }, context(tool)), {
    ...scope, status: 'unavailable', reason: 'runbook_unapproved',
  });
  await rejects(handler({ ...args, topic: '../private-source' }, context(tool)), {
    message: 'ACCESS_DENIED',
  });
  strictEqual(ledger.length, 1);
  deepStrictEqual(calls, ['knowledge', 'knowledge']);
});
