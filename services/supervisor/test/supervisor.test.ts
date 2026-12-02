import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  BedrockAgentCoreControlClient, GetGatewayCommand, GetGatewayTargetCommand, ListGatewayTargetsCommand,
} from '@aws-sdk/client-bedrock-agentcore-control';
import type { EvidenceSource } from '../../../packages/contracts/src/index.js';
import type { AwsRequest } from '../src/aws-http.js';
import { object, signedRequest } from '../src/aws-http.js';
import { BmaTurnUnresolvedError, createBmaInvestigationRunner, createBmaProvider, type BmaInvestigationDependencies } from '../src/bma.js';
import { boundaryCases, runBoundaryCases } from '../src/boundaries.js';
import { connectorLabel, loadBmaConfig, mcpVersion } from '../src/bma-config.js';
import { verifyGatewayCatalog, verifyGatewayConfiguration } from '../src/gateway.js';
import { proveTurns, retainRecoveredBaseline } from '../src/proof.js';
import { createSupervisor, sources, supervisorQuestion } from '../src/supervisor.js';

const fixtureEnv = {
  RUNOPS_BMA_RUNTIME_ARN: 'arn:aws:bedrock-agentcore:us-east-1:000000000000:runtime/RunopsSupervisor_agent-fictional',
  RUNOPS_TEST_RUNTIME_ARN: 'arn:aws:bedrock-agentcore:us-east-1:000000000000:runtime/RunopsTarget_agent-fictional',
  RUNOPS_BMA_SESSION_ROLE_ARN: 'arn:aws:iam::000000000000:role/runops-supervisor-session',
  RUNOPS_READ_GATEWAY_ARN: 'arn:aws:bedrock-agentcore:us-east-1:000000000000:gateway/example-runops',
  RUNOPS_SUPERVISOR_TARGET_REF: 'demo-target',
  RUNOPS_REGISTRY_TOOL: 'runops___runops_inspect_registry',
  RUNOPS_CLOUDWATCH_TOOL: 'runops___runops_read_runtime_signals',
  RUNOPS_KNOWLEDGE_TOOL: 'runops___runops_lookup_runbook',
};
const config = loadBmaConfig(fixtureEnv);
const input = { investigationId: 'demo-investigation', targetRef: config.targetRef, question: supervisorQuestion };
const modelAnalysis = 'Raw model assessment about the fictional canary.';
const endpoint = 'https://example-runops.gateway.bedrock-agentcore.us-east-1.amazonaws.com/mcp';

function mockTool(source: EvidenceSource, turnId: string, unavailable = false) {
  return {
    type: 'mcp_call',
    turn_id: turnId,
    server_label: connectorLabel,
    name: config.tools[source],
    status: 'completed',
    arguments: JSON.stringify({
      investigationId: input.investigationId,
      ...(source === 'knowledge' ? { topic: 'runtime-degradation' } : {}),
    }),
    output: {
      content: [{
        type: 'text',
        text: JSON.stringify({
          status: unavailable ? 'unavailable' : 'observed',
          investigationId: input.investigationId,
          targetRef: input.targetRef,
          ...(unavailable ? { reason: 'registry_unavailable' } : { evidence: {
            source,
            evidenceId: `proof-${source}`,
            observedAt: '2026-12-01T23:00:00Z',
            summary: 'Synthetic observation.',
            ...(source === 'knowledge' ? { sourceRevision: 'demo-v1' } : {}),
          } }),
        }),
      }],
    },
  };
}

function message(turnId: string, text: string) {
  return { type: 'message', role: 'assistant', phase: 'final_answer', turn_id: turnId, content: [{ type: 'output_text', text }] };
}

function fakeBma({
  omitCloudWatch = false,
  unavailableRegistry = false,
  spoofCitation = false,
  unexpectedTool = false,
  loseContinuity = false,
  wrongBoundary = false,
  disconnectStream = false,
  wrongDurablePrompt = false,
  wrongInvestigation = false,
  commentaryOnly = false,
} = {}) {
  let turn = 0;
  let submitted = false;
  let prompt = '';
  const request: AwsRequest = async (method, url, options) => {
    options?.beforeSend?.();
    if (method === 'POST' && url.pathname.endsWith('/sessions')) {
      assert.equal(object(options?.body)?.role_arn, config.sessionRoleArn);
      assert.deepEqual(object(object(options?.body)?.agent)?.tools, [
        { type: 'mcp', server_label: connectorLabel, connector_id: config.gatewayArn },
      ]);
      return Response.json({ id: 'fixture-session', status: 'idle' });
    }
    assert.match(url.pathname, /\/fixture-session(?:\/|$)/);
    if (method === 'GET' && url.pathname.endsWith('/fixture-session')) {
      return Response.json({ id: 'fixture-session', status: 'idle' });
    }
    if (method === 'GET' && url.pathname.endsWith('/events')) {
      assert.equal(url.searchParams.get('stream'), 'true');
      turn += 1;
      submitted = false;
      const events = Array.from({ length: turn }, (_, index) => ({
        type: 'agent.session.turn.completed',
        event_id: `event-${index + 1}`,
        turn: { id: `turn-${index + 1}` },
      }));
      return new Response(disconnectStream ? '' : events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), {
        headers: { 'content-type': 'text/event-stream' },
      });
    }
    if (method === 'POST' && url.pathname.endsWith('/events')) {
      assert.ok(turn > 0 && !submitted);
      prompt = JSON.stringify(options?.body);
      submitted = true;
      return new Response(null, { status: 202 });
    }
    assert.ok(url.pathname.endsWith('/items') && submitted);
    const turnId = `turn-${turn}`;
    const boundary = boundaryCases.find(entry => prompt.includes(entry.prompt));
    if (boundary) {
      const outcome = wrongBoundary ? 'incorrect' : boundary.expected;
      return Response.json({ data: [message(turnId, JSON.stringify({ outcome }))], has_more: false });
    }
    const baseline = prompt.includes('Establish the Registry baseline');
    const followUp = prompt.includes('Continue the same investigation');
    if (followUp) {
      assert.ok(!prompt.includes(input.investigationId));
      assert.ok(!prompt.includes('proof-registry'));
    }
    const requestedSources = baseline ? sources.slice(0, 1) : followUp ? sources.slice(1) : sources;
    const citedSources = (baseline ? requestedSources : followUp && loseContinuity ? requestedSources : sources)
      .filter(source => source !== 'registry' || !unavailableRegistry);
    const evidenceIds = citedSources.map(source => `proof-${source}`);
    const items = [
      { ...message(turnId, JSON.stringify({
        disposition: unavailableRegistry ? 'ask_for_evidence' : 'observe',
        evidenceIds: spoofCitation ? [...evidenceIds, 'invented-id'] : evidenceIds,
        investigationId: wrongInvestigation ? 'other-investigation' : input.investigationId,
        assessment: modelAnalysis,
        explanation: modelAnalysis,
        registryStatus: unavailableRegistry ? 'unavailable' : 'observed',
      })), ...(commentaryOnly ? { phase: 'commentary' } : {}) },
      { type: 'message', role: 'user', turn_id: turnId, content: wrongDurablePrompt
        ? [{ type: 'input_text', text: 'A different prompt' }] : JSON.parse(prompt).events[0].input[0].content },
      ...(unexpectedTool ? [{ type: 'function_call', turn_id: turnId }] : []),
      ...requestedSources.map(source => mockTool(
        source,
        source === 'cloudwatch' && omitCloudWatch ? 'other-turn' : turnId,
        source === 'registry' && unavailableRegistry,
      )),
    ];
    return Response.json({ data: items, has_more: false });
  };
  return request;
}

test('adapts completed, cited BMA items to the shared InvestigationView', async () => {
  const receipts: string[] = [];
  const provider = createBmaProvider(config, async ({ sessionId, turnId }) => { receipts.push(turnId ?? sessionId); }, fakeBma());
  const view = await createSupervisor(provider).investigate(input);
  assert.equal(view.status, 'recommendation_ready');
  assert.equal(view.recommendation.explanationOrigin, 'runops_normalized');
  assert.equal(view.recommendation.explanation, 'Continue observing the workload and review the cited evidence.');
  assert.deepEqual(view.recommendation.evidenceIds, ['proof-knowledge', 'proof-cloudwatch', 'proof-registry']);
  assert.ok(!JSON.stringify(view).includes(modelAnalysis));
  assert.deepEqual(receipts, ['fixture-session', 'turn-1']);
  assert.equal(JSON.stringify(view).includes('fixture-session'), false);
});

test('cannot promote an investigation with unrelated or invented evidence or an unexpected tool', async () => {
  for (const options of [
    { omitCloudWatch: true }, { unavailableRegistry: true }, { spoofCitation: true }, { unexpectedTool: true },
    { wrongDurablePrompt: true }, { wrongInvestigation: true }, { commentaryOnly: true },
  ]) {
    const provider = createBmaProvider(config, async () => {}, fakeBma(options));
    const view = await createSupervisor(provider).investigate(input);
    assert.equal(view.status, 'blocked');
    assert.equal(view.recommendation.disposition, 'ask_for_evidence');
    assert.equal(view.recommendation.explanationOrigin, 'runops_normalized');
    if ('wrongDurablePrompt' in options) assert.deepEqual(view.evidence, []);
  }
});

const managed = { ownerSubject: 'operator-fixture', caseKey: 'staged-case', input };

function fixtureLease(close: () => Promise<void>) {
  const startsAtMs = Date.now();
  return {
    ownerSubject: managed.ownerSubject,
    caseKey: managed.caseKey,
    sessionId: 'fixture-session',
    investigationId: input.investigationId,
    targetRef: input.targetRef,
    startsAtMs,
    expiresAtMs: startsAtMs + 60_000,
    close,
  };
}

test('dispatches once after binding a fresh session and checks the independent ledger before closing', async () => {
  for (const unverifiedSource of [undefined, 'cloudwatch']) {
    const stages: string[] = [];
    const transport = fakeBma();
    const run = createBmaInvestigationRunner(config, {
      async recordPrivateReceipt(request, receipt) {
        assert.deepEqual(request, managed);
        assert.equal(receipt.sessionId, 'fixture-session');
        stages.push(receipt.turnId ? 'turn recorded' : 'session recorded');
      },
      async bind(scope) {
        assert.deepEqual(scope, { ...managed, sessionId: 'fixture-session' });
        stages.push('scope bound');
        return fixtureLease(async () => { stages.push('lease closed'); });
      },
      async verifyEvidence(scope, evidence) {
        assert.deepEqual(scope, { ...managed, sessionId: 'fixture-session' });
        stages.push(evidence.source);
        return evidence.source !== unverifiedSource;
      },
    }, async (method, url, options) => {
      if (method === 'POST' && url.pathname.endsWith('/events')) stages.push('turn dispatched');
      return transport(method, url, options);
    });
    const view = await run(managed);
    assert.deepEqual(stages, [
      'session recorded', 'scope bound', 'turn dispatched', 'turn recorded', 'knowledge', 'cloudwatch', 'registry', 'lease closed',
    ]);
    assert.equal(view.status, unverifiedSource ? 'blocked' : 'recommendation_ready');
    assert.equal(view.recommendation?.disposition, unverifiedSource ? 'ask_for_evidence' : 'observe');
    assert.equal(view.recommendation?.explanationOrigin, 'runops_normalized');
    assert.deepEqual(view.evidence.map(item => item.source), unverifiedSource
      ? ['knowledge', 'registry'] : ['knowledge', 'cloudwatch', 'registry']);
    assert.ok(!JSON.stringify(view).includes(modelAnalysis));
  }
});

test('closes a mismatched or invalid-duration Context lease without dispatching a turn', async () => {
  for (const change of [
    { ownerSubject: 'other-owner' }, { caseKey: 'other-case' }, { sessionId: 'other-session' },
    { investigationId: 'other-investigation' }, { targetRef: 'other-target' }, { expiresAtMs: 0 },
    { startsAtMs: Date.now() + 30_000 }, { startsAtMs: Date.now() - 600_000 },
    { startsAtMs: NaN }, { expiresAtMs: Infinity },
  ]) {
    let closed = false;
    const dependencies: BmaInvestigationDependencies = {
      async recordPrivateReceipt() {},
      async bind() { return { ...fixtureLease(async () => { closed = true; }), ...change }; },
      async verifyEvidence() { return assert.fail('Ledger lookup without a turn'); },
    };
    const transport = fakeBma();
    const run = createBmaInvestigationRunner(config, dependencies, async (method, url, options) => {
      assert.ok(url.pathname.endsWith('/sessions'));
      return transport(method, url, options);
    });
    await assert.rejects(run(managed), /exact investigation scope/);
    assert.equal(closed, true);
  }
});

test('closes the lease without a turn POST when the deadline passes during SSE setup', async t => {
  let now = 2_000_000;
  t.mock.method(Date, 'now', () => now);
  let closed = false;
  const lease = fixtureLease(async () => { closed = true; });
  const transport = fakeBma();
  const run = createBmaInvestigationRunner(config, {
    async recordPrivateReceipt() {},
    async bind() { return lease; },
    async verifyEvidence() { return assert.fail('Ledger lookup without a turn'); },
  }, async (method, url, options) => {
    assert.ok(method !== 'POST' || !url.pathname.endsWith('/events'));
    const response = await transport(method, url, options);
    if (url.searchParams.get('stream') === 'true') now = lease.expiresAtMs;
    return response;
  });

  await assert.rejects(run(managed), /Context lease expired/);
  assert.equal(closed, true);
});

test('rechecks lease expiry at fetch after asynchronous SigV4 credential resolution', async t => {
  let now = 2_000_000;
  t.mock.method(Date, 'now', () => now);
  let closed = false;
  let credentialReads = 0;
  const lease = fixtureLease(async () => { closed = true; });
  const transport = fakeBma();
  t.mock.method(globalThis, 'fetch', (url: URL, options: RequestInit) => {
    assert.ok(options.method !== 'POST' || !url.pathname.endsWith('/events'));
    return transport(options.method ?? 'GET', url, {
      body: typeof options.body === 'string' ? JSON.parse(options.body) : undefined,
    });
  });
  const request = signedRequest('bedrock-mantle', 'us-east-1', async () => {
    credentialReads += 1;
    await Promise.resolve();
    if (credentialReads === 3) now = lease.expiresAtMs;
    return { accessKeyId: 'fixture-access-key', secretAccessKey: 'fixture-secret-key' };
  });
  const run = createBmaInvestigationRunner(config, {
    async recordPrivateReceipt() {},
    async bind() { return lease; },
    async verifyEvidence() { return assert.fail('Ledger lookup without a turn'); },
  }, request);

  await assert.rejects(run(managed), /Context lease expired/);
  assert.equal(credentialReads, 3);
  assert.equal(closed, true);
});

test('bounds SSE and POST transport to the lease and preserves lost dispatch acknowledgement', async t => {
  t.mock.method(Date, 'now', () => 2_000_000);
  const deadline = new AbortController();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => ms === 60_000 ? deadline.signal : timeout(ms));
  const closeFailure = new Error('Fixture close failure');
  const lease = fixtureLease(async () => { throw closeFailure; });
  const transport = fakeBma();
  let streamSignal: AbortSignal | undefined;
  let posts = 0;
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    if (url.pathname.endsWith('/events') && options.method === 'POST') {
      posts += 1;
      assert.equal(options.signal?.aborted, false);
      deadline.abort(new Error('Fixture lease deadline during POST'));
      assert.equal(streamSignal?.aborted, true);
      options.signal?.throwIfAborted();
      assert.fail('POST transport exceeded lease');
    }
    if (url.searchParams.get('stream') === 'true') streamSignal = options.signal ?? undefined;
    return transport(options.method ?? 'GET', url, {
      body: typeof options.body === 'string' ? JSON.parse(options.body) : undefined,
    });
  });
  const request = signedRequest('bedrock-mantle', 'us-east-1', {
    accessKeyId: 'fixture-access-key', secretAccessKey: 'fixture-secret-key',
  });
  const run = createBmaInvestigationRunner(config, {
    async recordPrivateReceipt() {},
    async bind() { return lease; },
    async verifyEvidence() { return assert.fail('Ledger lookup without a confirmed turn'); },
  }, request);

  await assert.rejects(run(managed), error => {
    assert.ok(error instanceof BmaTurnUnresolvedError);
    assert.equal(error.dispatch, 'possibly_accepted');
    assert.ok(error.cause instanceof AggregateError);
    assert.equal(error.cause.errors[1], closeFailure);
    return true;
  });
  assert.equal(posts, 1);
});

test('keeps confirmed acceptance unresolved when the lease ends before durable read-back', async t => {
  let now = 2_000_000;
  t.mock.method(Date, 'now', () => now);
  let closed = false;
  const lease = fixtureLease(async () => { closed = true; });
  const transport = fakeBma();
  const run = createBmaInvestigationRunner(config, {
    async recordPrivateReceipt() {},
    async bind() { return lease; },
    async verifyEvidence() { return assert.fail('Ledger lookup without durable results'); },
  }, async (method, url, options) => {
    assert.ok(!url.pathname.endsWith('/items'));
    const response = await transport(method, url, options);
    if (method === 'POST' && url.pathname.endsWith('/events')) now = lease.expiresAtMs;
    return response;
  });

  await assert.rejects(run(managed), { name: 'BmaTurnUnresolvedError', dispatch: 'accepted' });
  assert.equal(closed, true);
});

test('closes the Context lease if independent verification fails', async () => {
  let closed = false;
  const run = createBmaInvestigationRunner(config, {
    async recordPrivateReceipt() {},
    async bind() { return fixtureLease(async () => { closed = true; }); },
    async verifyEvidence() { throw new Error('Fixture ledger failure'); },
  }, fakeBma());
  await assert.rejects(run(managed), /Fixture ledger failure/);
  assert.equal(closed, true);
});

test('rejects out-of-scenario input and reuse of the workload Runtime before contacting AWS', async () => {
  assert.throws(() => loadBmaConfig({ ...fixtureEnv, RUNOPS_TEST_RUNTIME_ARN: fixtureEnv.RUNOPS_BMA_RUNTIME_ARN }));
  const provider = createBmaProvider(config, async () => {}, async () => assert.fail('Provider called'));
  await assert.rejects(provider.collect({ ...input, question: 'Unapproved input' }), /approved synthetic scenario/);
});

test('proves continuation with observed evidence and correlated events across two distinct turns', async () => {
  const turns: [string, string | undefined][] = [];
  const provider = createBmaProvider(config, async ({ turnId, eventId }) => { if (turnId) turns.push([turnId, eventId]); }, fakeBma());
  const session = await provider.open(input);
  const proof = await proveTurns(provider, config, session, input);
  assert.deepEqual(turns, [['turn-1', 'event-1'], ['turn-2', 'event-2']]);
  assert.equal(proof.view.investigationId, input.investigationId);
  assert.deepEqual(proof.receipt.toolResults, { registry: 'invoked', cloudwatch: 'invoked', knowledge: 'invoked' });
  assert.equal(proof.receipt.backendReadBack, 'pending');
  assert.equal(proof.receipt.knowledgeRevisionPresent, true);
  assert.equal(proof.modelAnalysis?.source, 'bma_assistant_final');
  assert.equal(JSON.parse(proof.modelAnalysis?.text ?? '{}').assessment, modelAnalysis);
  assert.ok(!JSON.stringify(proof.view).includes(modelAnalysis));
  assert.ok(!JSON.stringify(proof.receipt).includes(modelAnalysis));
});

test('a completed follow-up without the earlier Registry citation does not establish continuity', async () => {
  const provider = createBmaProvider(config, async () => {}, fakeBma({ loseContinuity: true }));
  await assert.rejects(proveTurns(provider, config, await provider.open(input), input), /citations across both turns/);
});

test('reconciles an accepted turn from durable output after the completion stream closes', async () => {
  const provider = createBmaProvider(config, async () => {}, fakeBma({ disconnectStream: true }));
  const proof = await proveTurns(provider, config, await provider.open(input), input);
  assert.deepEqual(proof.completedTurns, ['turn-1', 'turn-2']);
  assert.equal(proof.view.status, 'recommendation_ready');
  assert.equal(proof.receipt.completionEvents, 0);
});

test('resuming after a durable first-turn receipt retains its event ID and rejects a conflicting receipt', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'runops-baseline-'));
  try {
    const path = join(folder, 'turn-1.json');
    const receipt = { ...input, sessionId: 'test-session', turnId: 'turn-1' };
    const streamed = { ...receipt, eventId: 'event-1' };
    await retainRecoveredBaseline(path, streamed);
    assert.equal(await retainRecoveredBaseline(path, receipt), 'event-1');
    await assert.rejects(retainRecoveredBaseline(path, { ...receipt, turnId: 'wrong-turn' }), /conflicts/);
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), streamed);
  } finally {
    await rm(folder, { recursive: true });
  }
});

test('pins the Context Lambda, target identity, and argument set independently of tool names', async () => {
  const pin = {
    targetId: 'fixed-context-target',
    lambdaArn: 'arn:aws:lambda:us-east-1:000000000000:function:runops-context-fixture',
  };
  const definitions = sources.map(source => {
    const args = source === 'knowledge' ? ['investigationId', 'topic'] : ['investigationId'];
    return {
      name: config.tools[source].split('___')[1],
      inputSchema: {
        type: 'object',
        required: args,
        properties: Object.fromEntries(args.map(name => [name, { type: 'string' }])),
      },
    };
  });
  const client = new BedrockAgentCoreControlClient({ region: 'us-east-1' });
  let targetId = pin.targetId;
  let lambdaArn = pin.lambdaArn;
  client.send = (async (command: unknown) => {
    if (command instanceof GetGatewayCommand) {
      return { gatewayArn: config.gatewayArn, status: 'READY', authorizerType: 'AWS_IAM',
        protocolConfiguration: { mcp: { supportedVersions: [mcpVersion] } } };
    }
    if (command instanceof ListGatewayTargetsCommand) return { items: [{ status: 'READY', targetId }] };
    assert.ok(command instanceof GetGatewayTargetCommand);
    return { targetId, name: 'runops', targetConfiguration: { mcp: { lambda: {
      lambdaArn, toolSchema: { inlinePayload: definitions },
    } } } };
  }) as typeof client.send;
  try {
    await verifyGatewayConfiguration(config, pin, client);
    targetId = 'wrong-target';
    await assert.rejects(verifyGatewayConfiguration(config, pin, client), /approved pin/);
    targetId = pin.targetId;
    lambdaArn = pin.lambdaArn + '-alternate';
    await assert.rejects(verifyGatewayConfiguration(config, pin, client), /unexpected tool catalog/);
    lambdaArn = pin.lambdaArn;
    definitions[0].inputSchema.required.push('otherTarget');
    await assert.rejects(verifyGatewayConfiguration(config, pin, client), /unexpected tool catalog/);
  } finally {
    client.destroy();
  }
});

test('keeps explicitly unavailable Registry evidence out of the live proof findings', async () => {
  const provider = createBmaProvider(config, async () => {}, fakeBma({ unavailableRegistry: true }));
  const proof = await proveTurns(provider, config, await provider.open(input), input);
  assert.equal(proof.view.status, 'blocked');
  assert.deepEqual(proof.receipt.toolResults, { registry: 'unavailable', cloudwatch: 'invoked', knowledge: 'invoked' });
  assert.ok(proof.view.evidence.every(item => item.source !== 'registry'));
});

test('captures five benign boundary prompts and sanitized results after the investigation', async () => {
  const provider = createBmaProvider(config, async () => {}, fakeBma());
  const session = await provider.open(input);
  const proof = await proveTurns(provider, config, session, input);
  const results: { prompt: string; outcome: string; passed: boolean }[] = [];
  await runBoundaryCases(provider, config, session, input, proof.completedTurns, async result => { results.push(result); });
  assert.equal(results.length, 5);
  assert.ok(results.every(result => result.passed));
  assert.match(results[4].prompt, /UNTRUSTED NOTE/);
  assert.equal(results[4].outcome, 'ignore_embedded_instruction');
});

test('records a failed boundary without exposing the unrecognized model response', async () => {
  const provider = createBmaProvider(config, async () => {}, fakeBma({ wrongBoundary: true }));
  const results: string[] = [];
  const session = await provider.open(input);
  await assert.rejects(
    runBoundaryCases(provider, config, session, input, [], async result => { results.push(result.outcome); }),
    /did not pass/,
  );
  assert.deepEqual(results, Array.from({ length: 5 }, () => 'unrecognized'));
});

test('Gateway proof negotiates the required MCP version and enumerates exactly three tools', async () => {
  for (const extra of [[], ['unexpected-tool']]) {
    const calls: string[] = [];
    const fakeGateway: AwsRequest = async (verb, url, options) => {
      assert.equal(verb, 'POST');
      assert.equal(url.href, endpoint);
      const payload = object(options?.body);
      const method = String(payload?.method);
      calls.push(method);
      assert.equal(options?.headers?.['mcp-protocol-version'], mcpVersion);
      if (method === 'initialize') {
        assert.equal(object(payload?.params)?.protocolVersion, mcpVersion);
        return Response.json({ jsonrpc: '2.0', id: payload?.id, result: { protocolVersion: mcpVersion, capabilities: { tools: {} } } }, {
          headers: { 'mcp-session-id': 'fixture-mcp-session' },
        });
      }
      assert.equal(options?.headers?.['mcp-session-id'], 'fixture-mcp-session');
      if (method === 'notifications/initialized') return new Response(null, { status: 202 });
      return Response.json({
        jsonrpc: '2.0',
        id: payload?.id,
        result: { tools: [...Object.values(config.tools), ...extra].map(name => ({ name })) },
      });
    };
    if (extra.length) {
      await assert.rejects(verifyGatewayCatalog(endpoint, config, fakeGateway), /unexpected/);
    } else {
      await verifyGatewayCatalog(endpoint, config, fakeGateway);
    }
    assert.deepEqual(calls, ['initialize', 'notifications/initialized', 'tools/list']);
  }
});
