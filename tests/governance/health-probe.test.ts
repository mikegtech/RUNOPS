import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindHealthProbe, type HealthInvocationClient, type HealthCleanupClient } from '../../services/governance/health-probe.ts';

const runtimeArn = 'arn:aws:bedrock-agentcore:us-east-1:000000000000:runtime/synthetic-test';
const denial = { name: 'AccessDeniedException', message: 'Synthetic workload is quarantined.', httpStatusCode: 403 };
const signal = () => new AbortController().signal;

function fixture() {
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
      return { $metadata: { httpStatusCode: stopStatus }, runtimeSessionId: input.runtimeSessionId };
    },
  };
  return {
    invokes, stops,
    bind: (quarantineDenial?: typeof denial, maxInvocations = 3) =>
      bindHealthProbe({ runtimeArn, invoke, cleanup, quarantineDenial, maxInvocations }),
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

test('the fixed health probe uses one fresh session and stops that exact session', async () => {
  const f = fixture();
  const probe = await f.bind();
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.deepEqual(await probe(runtimeArn, signal()), {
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

test('an unbound or already cancelled target produces no invocation or cleanup', async () => {
  const f = fixture();
  const probe = await f.bind();
  assert.equal((await probe(runtimeArn + '-other', signal())).outcome, 'inconclusive');
  assert.equal((await probe(runtimeArn, AbortSignal.abort())).outcome, 'inconclusive');
  assert.deepEqual(f.invokes, []);
  assert.deepEqual(f.stops, []);
});

test('generic access denial stays inconclusive while the exact configured quarantine denial is recognized', async () => {
  const f = fixture();
  const probe = await f.bind(denial);
  f.setError(deniedInvocation('Synthetic permission denied.'));
  assert.equal((await probe(runtimeArn, signal())).outcome, 'inconclusive');
  f.setError(deniedInvocation(denial.message));
  assert.equal((await probe(runtimeArn, signal())).outcome, 'quarantine_enforced');
  assert.equal(f.invokes.length, 2);
  assert.deepEqual(f.stops, []);
});

test('an ambiguous invocation or oversized response attempts cleanup but remains inconclusive', async () => {
  const f = fixture();
  const probe = await f.bind();
  f.setBody(' '.repeat(1_025));
  assert.equal((await probe(runtimeArn, signal())).outcome, 'inconclusive');
  f.setError(new DOMException('Synthetic timeout', 'TimeoutError'));
  assert.equal((await probe(runtimeArn, signal())).outcome, 'inconclusive');
  assert.equal(f.stops.length, 2);
});

test('a successful health response with unsuccessful session cleanup remains inconclusive', async () => {
  const f = fixture();
  const probe = await f.bind();
  f.setStopStatus(503);
  assert.equal((await probe(runtimeArn, signal())).outcome, 'inconclusive');
  assert.equal(f.stops.length, 1);
});

test('a bound probe stops invoking when its approved call budget is exhausted', async () => {
  const f = fixture();
  const probe = await f.bind(undefined, 1);
  const attempts = await Promise.all([probe(runtimeArn, signal()), probe(runtimeArn, signal())]);
  assert.equal(attempts[0].outcome, 'invocation_succeeded');
  assert.equal(attempts[1].outcome, 'inconclusive');
  assert.equal(f.invokes.length, 1);
  assert.equal(f.stops.length, 1);
});
