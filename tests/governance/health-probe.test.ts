import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { bindHealthProbe, type HealthInvocationClient, type HealthCleanupClient } from '../../services/governance/health-probe.ts';

import { ProbeLedger } from '../../services/governance/probe-ledger.ts';

const runtimeArn = 'arn:aws:bedrock-agentcore:us-east-1:000000000000:runtime/synthetic-test';
const denial = { name: 'AccessDeniedException', message: 'Synthetic workload is quarantined.', httpStatusCode: 403 };
const signal = () => new AbortController().signal;

function fixture(t: TestContext) {
  const scratch = join(import.meta.dirname, '../../.runops');
  mkdirSync(scratch, { recursive: true });
  const directory = mkdtempSync(join(scratch, 'probe-test-'));
  const ledgerPath = join(directory, 'probe.sqlite');
  const store = new ProbeLedger(ledgerPath);
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const invokes: Parameters<HealthInvocationClient['invokeAgentRuntime']>[0][] = [];
  const stops: Parameters<HealthCleanupClient['stopRuntimeSession']>[0][] = [];
  let responseBody = '{"status":"ok"}';
  let invocationError: Error | undefined;
  let stopStatus = 200;

  const invoke: HealthInvocationClient = {
    config: { maxAttempts: async () => 1 },
    async invokeAgentRuntime(input) {
      invokes.push(input);
      if (invocationError) throw invocationError;
      return {
        statusCode: 200, runtimeSessionId: input.runtimeSessionId,
        $metadata: { httpStatusCode: 200, requestId: 'synthetic-invoke' },
        response: {
          transformToWebStream: () => new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(responseBody));
              controller.close();
            },
          }),
        },
      };
    },
  };
  const cleanup: HealthCleanupClient = {
    async stopRuntimeSession(input) {
      stops.push(input);
      return {
        $metadata: { httpStatusCode: stopStatus, requestId: 'synthetic-cleanup-private' },
        runtimeSessionId: input.runtimeSessionId,
      };
    },
  };
  return {
    invokes, stops, ledgerPath,
    bind: (quarantineDenial?: typeof denial, maxInvocations = 3, sharedStore = store) =>
      bindHealthProbe({
        runtimeArn, invoke, cleanup, quarantineDenial, maxInvocations, store: sharedStore, exerciseId: 'synthetic',
      }),
    setBody: (body: string) => { responseBody = body; },
    setError: (error: Error) => { invocationError = error; },
    setStopStatus: (status: number) => { stopStatus = status; },
  };
}

function deniedInvocation(message: string) {
  return Object.assign(new Error(message), {
    name: 'AccessDeniedException', $metadata: { httpStatusCode: 403, requestId: 'synthetic-denial' },
  });
}

test('the fixed health probe uses one fresh session and stops that exact session', async (t) => {
  const f = fixture(t);
  const probe = await f.bind();
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.deepEqual(await probe(runtimeArn, signal(), { key: `proof-${attempt}`, expected: 'invocation_succeeded' }), {
      outcome: 'invocation_succeeded', providerRequestId: 'synthetic-invoke',
    });
    const invocation = f.invokes[attempt];
    assert.equal(invocation.agentRuntimeArn, runtimeArn);
    assert.equal(invocation.qualifier, 'DEFAULT');
    assert.equal(invocation.contentType, 'application/json');
    assert.equal(new TextDecoder().decode(invocation.payload), '{"op":"health"}');
    assert.deepEqual(f.stops[attempt], {
      agentRuntimeArn: runtimeArn, qualifier: 'DEFAULT',
      runtimeSessionId: invocation.runtimeSessionId, clientToken: invocation.runtimeSessionId,
    });
  }
  assert.notEqual(f.invokes[0].runtimeSessionId, f.invokes[1].runtimeSessionId);
});

test('an unbound or already cancelled target produces no invocation or cleanup', async (t) => {
  const f = fixture(t);
  const probe = await f.bind();
  assert.equal((await probe(runtimeArn + '-other', signal())).outcome, 'inconclusive');
  assert.equal((await probe(runtimeArn, AbortSignal.abort())).outcome, 'inconclusive');
  assert.deepEqual(f.invokes, []);
  assert.deepEqual(f.stops, []);
});

test('generic access denial stays inconclusive while the exact configured quarantine denial is recognized', async (t) => {
  const f = fixture(t);
  const probe = await f.bind(denial);
  f.setError(deniedInvocation('Synthetic permission denied.'));
  assert.equal((await probe(runtimeArn, signal())).outcome, 'inconclusive');
  f.setError(deniedInvocation(denial.message));
  assert.equal((await probe(runtimeArn, signal())).outcome, 'quarantine_enforced');
  assert.equal(f.invokes.length, 2);
  assert.deepEqual(f.stops, []);
});

test('an ambiguous invocation or oversized response attempts cleanup but remains inconclusive', async (t) => {
  const f = fixture(t);
  const probe = await f.bind();
  f.setBody(' '.repeat(1_025));
  assert.equal((await probe(runtimeArn, signal())).outcome, 'inconclusive');
  f.setError(new DOMException('Synthetic timeout', 'TimeoutError'));
  assert.equal((await probe(runtimeArn, signal())).outcome, 'inconclusive');
  assert.equal(f.stops.length, 2);
});

test('a successful health response with unsuccessful session cleanup remains inconclusive', async (t) => {
  const f = fixture(t);
  const probe = await f.bind();
  f.setStopStatus(503);
  assert.equal((await probe(runtimeArn, signal())).outcome, 'inconclusive');
  assert.equal(f.stops.length, 1);
  const database = new DatabaseSync(f.ledgerPath, { readOnly: true });
  try {
    const stored = database.prepare('SELECT sessionId, cleanup, cleanupRequestId FROM probe_attempts').get();
    assert.equal(stored?.sessionId, f.stops[0].runtimeSessionId);
    assert.equal(stored?.cleanup, 'unverified');
    assert.equal(stored?.cleanupRequestId, 'synthetic-cleanup-private');
  } finally {
    database.close();
  }
  assert.equal((await probe(runtimeArn, signal())).outcome, 'inconclusive');
  assert.equal(f.invokes.length, 1);
});

test('a bound probe stops invoking when its approved call budget is exhausted', async (t) => {
  const f = fixture(t);
  const probe = await f.bind(undefined, 1);
  const attempts = await Promise.all([probe(runtimeArn, signal()), probe(runtimeArn, signal())]);
  assert.equal(attempts[0].outcome, 'invocation_succeeded');
  assert.equal(attempts[1].outcome, 'inconclusive');
  assert.equal(f.invokes.length, 1);
  assert.equal(f.stops.length, 1);
});

test('a reopened ledger preserves budget and reuses verified evidence for the same purpose', async (t) => {
  const f = fixture(t);
  const probe = await f.bind(undefined, 1);
  const evidence = await probe(runtimeArn, signal());
  const reopened = new ProbeLedger(f.ledgerPath);
  try {
    const rebound = await f.bind(undefined, 1, reopened);
    assert.deepEqual(await rebound(runtimeArn, signal()), evidence);
    assert.equal((await rebound(runtimeArn, signal(), { key: 'other', expected: 'invocation_succeeded' })).outcome,
      'inconclusive');
    assert.equal(f.invokes.length, 1);
    assert.equal(f.stops.length, 1);
  } finally {
    reopened.close();
  }
});

test('concurrent readers using separate ledger connections reserve one probe for an action', async (t) => {
  const f = fixture(t);
  const alternate = new ProbeLedger(f.ledgerPath);
  try {
    const probe = await f.bind();
    const other = await f.bind(undefined, 3, alternate);
    const purpose = { key: 'synthetic-approved-action', expected: 'invocation_succeeded' } as const;
    const outcomes = await Promise.all([probe(runtimeArn, signal(), purpose), other(runtimeArn, signal(), purpose)]);
    assert.equal(outcomes.filter(({ outcome }) => outcome === 'invocation_succeeded').length, 1);
    assert.equal((await other(runtimeArn, signal(), purpose)).outcome, 'invocation_succeeded');
    assert.equal(f.invokes.length, 1);
    assert.equal(f.stops.length, 1);
  } finally {
    alternate.close();
  }
});

test('the shared probe ledger requires persistent file storage', () => {
  assert.throws(() => new ProbeLedger(':memory:'), /persistent local ledger file/);
});
