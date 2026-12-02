import { createHash } from 'node:crypto';
import { deepStrictEqual, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { readPinnedRunbook } from './runbook.js';
import { readBoundRuntimeSignals } from './signals.js';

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
