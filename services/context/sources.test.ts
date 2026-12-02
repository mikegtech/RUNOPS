import { createHash } from 'node:crypto';
import { deepStrictEqual, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { readPinnedRunbook } from './runbook.js';
import { readBoundRuntimeSignals } from './signals.js';
import { readRecordedProbe } from './probe.js';
import { createPrivateTrialHandler } from './lab.js';

test('reads an exact reviewed runbook pin and denies changed bytes', () => {
  const markdown = '# Synthetic fixture\n\n*Draft pending review.*\n\n1. Read scoped evidence.\n';
  const approval = {
    sourceCommit: 'a'.repeat(40),
    revision: 'verification-gap-r1',
    sha256: createHash('sha256').update(markdown).digest('hex'),
  };
  const result = readPinnedRunbook('verification-gap', approval, markdown);
  strictEqual(result.status, 'observed');
  if (result.status === 'observed') {
    deepStrictEqual(result.observation, {
      title: 'Synthetic fixture', steps: ['Read scoped evidence.'],
      topic: 'verification-gap', sourceRevision: 'verification-gap-r1',
    });
  }
  deepStrictEqual(readPinnedRunbook('verification-gap', approval, markdown + '2. Changed step.\n'), {
    status: 'unavailable', reason: 'runbook_unapproved',
  });
});

test('reads only configured Runtime metric series and preserves zero and missing data', async () => {
  const tuple = [{ Name: 'Name', Value: 'synthetic-runtime-endpoint' }];
  const now = new Date('2026-12-02T12:00:59.000Z');
  const result = await readBoundRuntimeSignals({ invocations: tuple, throttles: tuple }, async input => {
    strictEqual(input.StartTime.toISOString(), '2026-12-02T11:45:00.000Z');
    strictEqual(input.EndTime.toISOString(), '2026-12-02T12:00:00.000Z');
    deepStrictEqual(input.MetricDataQueries.map(query => [
      query.Id, query.MetricStat.Metric.Dimensions, query.MetricStat.Period,
    ]), [['invocations', tuple, 60], ['throttles', tuple, 60]]);
    const time = new Date('2026-12-02T11:50:00.000Z');
    return { MetricDataResults: [
      { Id: 'invocations', StatusCode: 'Complete', Values: [7], Timestamps: [time] },
      { Id: 'errors', StatusCode: 'Complete', Values: [99], Timestamps: [time] },
      { Id: 'throttles', StatusCode: 'Complete', Values: [0], Timestamps: [time] },
    ] };
  }, now);
  strictEqual(result.status, 'observed');
  if (result.status === 'observed') {
    deepStrictEqual(result.observation, {
      windowStart: '2026-12-02T11:45:00.000Z', windowEnd: '2026-12-02T12:00:00.000Z',
      invocations: 7, errors: null, throttles: 0,
    });
  }
});

test('makes no telemetry call without a validated binding', async () => {
  const response = await readBoundRuntimeSignals(undefined, async () => {
    throw new Error('unexpected provider call');
  });
  deepStrictEqual(response, { status: 'unavailable', reason: 'insufficient_evidence' });
});

test('preserves controlled invalid-operation probe evidence without fabricating metrics', async () => {
  const recorded = JSON.stringify({
    targetRef: 'synthetic-canary', runtimeVersion: '2', outcome: 'controlled-invalid-operation',
    httpStatus: 424, stopVerified: true, probeRequestId: 'private-probe-fixture',
  });
  const result = await readRecordedProbe({
    targetRef: 'synthetic-canary', runtimeVersion: '2', probeOutcome: 'controlled-invalid-operation',
    startTime: Date.parse('2026-12-02T12:00:00Z'), endTime: Date.parse('2026-12-02T12:00:04Z'),
    sha256: createHash('sha256').update(recorded).digest('hex'),
  }, async () => ({ messages: [recorded] }));
  strictEqual(result.status, 'observed');
  if (result.status === 'observed') {
    strictEqual(result.observation.errors, null);
    deepStrictEqual(result.observation.recordedProbe, {
      kind: 'recorded-probe', outcome: 'controlled-invalid-operation',
      runtimeVersion: '2', httpStatus: 424, stopVerified: true,
    });
  }
});

test('retains a scoped observation and allowlisted provider correlation only in the private ledger', async () => {
  const binding = {
    investigationId: 'synthetic-investigation', targetRef: 'synthetic-target',
    privateSessionRef: 'synthetic-session', expiresAtMs: Date.now() + 10_000,
    gatewayId: 'fixture-gateway', targetId: 'fixture-lambda-target', targetName: 'fixture',
  };
  const entries: unknown[] = [];
  const handler = createPrivateTrialHandler(binding, {}, async message => {
    entries.push(JSON.parse(message));
  }, {
    inspectRegistry: async () => ({
      status: 'observed',
      observation: {
        provider: 'aws-agent-registry', recordType: 'AGENT', runtime: 'agentcore-runtime',
        owner: 'bound-account', provenance: 'auto-detected-runtime', eligibility: 'eligible',
        quarantineStatus: 'not_reported', discoverability: 'not_returned',
      },
      privateReceipt: { registryRequestId: 'fixture-provider-req', raw: 'discarded-value' },
    }),
  });
  const result = await handler({ investigationId: binding.investigationId }, { clientContext: { custom: {
    bedrockAgentCoreGatewayId: binding.gatewayId, bedrockAgentCoreTargetId: binding.targetId,
    bedrockAgentCoreToolName: 'fixture___runops_inspect_registry', bedrockAgentCoreAwsRequestId: 'fixture-gateway-req',
  } } });
  strictEqual(result.status, 'observed');
  if (result.status !== 'observed') return;
  deepStrictEqual(entries, [{
    evidenceId: result.evidence.evidenceId, tool: 'runops_inspect_registry',
    observedAt: result.evidence.observedAt, investigationId: binding.investigationId,
    targetRef: binding.targetRef, gatewayRequestId: 'fixture-gateway-req',
    observation: result.observation, providerReceipt: { registryRequestId: 'fixture-provider-req' },
  }]);
  strictEqual(JSON.stringify(result).includes('fixture-provider-req'), false);
});
