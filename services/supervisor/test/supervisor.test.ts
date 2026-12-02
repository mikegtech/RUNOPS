import assert from 'node:assert/strict';
import test from 'node:test';
import type { EvidenceSource } from '../../../packages/contracts/src/index.js';
import type { AwsRequest } from '../src/aws-http.js';
import { object } from '../src/aws-http.js';
import { createBmaProvider } from '../src/bma.js';
import { connectorLabel, loadBmaConfig, mcpVersion } from '../src/bma-config.js';
import { verifyGatewayCatalog } from '../src/gateway.js';
import { proveTurns } from '../src/proof.js';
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
          evidence: {
            source,
            evidenceId: `proof-${source}`,
            observedAt: '2026-12-01T23:00:00Z',
            summary: 'Synthetic observation.',
            ...(source === 'knowledge' ? { sourceRevision: 'demo-v1' } : {}),
          },
        }),
      }],
    },
  };
}

function message(turnId: string, text: string) {
  return { type: 'message', role: 'assistant', turn_id: turnId, content: [{ type: 'output_text', text }] };
}

function fakeBma({
  omitCloudWatch = false,
  unavailableRegistry = false,
  spoofCitation = false,
  unexpectedTool = false,
  loseContinuity = false,
} = {}) {
  let turn = 0;
  let token: string | undefined;
  let submitted = false;
  let acknowledgement = false;
  const request: AwsRequest = async (method, url, options) => {
    if (method === 'POST' && url.pathname.endsWith('/sessions')) {
      assert.equal(object(options?.body)?.role_arn, config.sessionRoleArn);
      assert.deepEqual(object(object(options?.body)?.agent)?.tools, [
        { type: 'mcp', server_label: connectorLabel, connector_id: config.gatewayArn },
      ]);
      return Response.json({ id: 'fixture-session', status: 'idle' });
    }
    assert.match(url.pathname, /\/fixture-session\//);
    if (method === 'GET' && url.pathname.endsWith('/events')) {
      assert.equal(url.searchParams.get('stream'), 'true');
      turn += 1;
      submitted = false;
      const current = { type: 'agent.session.turn.completed', turn: { id: `turn-${turn}` } };
      const replay = { type: 'agent.session.turn.completed', turn: { id: 'turn-1' } };
      const events = turn === 2 ? [replay, current] : [current];
      return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), {
        headers: { 'content-type': 'text/event-stream' },
      });
    }
    if (method === 'POST' && url.pathname.endsWith('/events')) {
      assert.ok(turn > 0 && !submitted);
      const body = JSON.stringify(options?.body);
      acknowledgement = body.includes('Reply only READY.');
      if (acknowledgement) token = body.match(/Remember (continuity-[a-z0-9-]+) /)?.[1];
      if (!acknowledgement && token) assert.ok(!body.includes(token));
      submitted = true;
      return new Response(null, { status: 202 });
    }
    assert.ok(url.pathname.endsWith('/items') && submitted);
    const turnId = `turn-${turn}`;
    if (acknowledgement) return Response.json({ data: [message(turnId, 'READY')], has_more: false });
    const evidenceIds = sources.map(source => `proof-${source}`);
    const items = [
      message(turnId, JSON.stringify({
        disposition: 'observe',
        evidenceIds: spoofCitation ? [...evidenceIds, 'invented-id'] : evidenceIds,
        ...(loseContinuity ? {} : { continuityToken: token }),
      })),
      ...(unexpectedTool ? [{ type: 'function_call', turn_id: turnId }] : []),
      ...sources.map(source => mockTool(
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
  assert.deepEqual(view.recommendation?.evidenceIds, ['proof-knowledge', 'proof-cloudwatch', 'proof-registry']);
  assert.deepEqual(receipts, ['fixture-session', 'turn-1']);
  assert.equal(JSON.stringify(view).includes('fixture-session'), false);
});

test('cannot promote an investigation with unrelated or invented evidence or an unexpected tool', async () => {
  for (const options of [
    { omitCloudWatch: true }, { unavailableRegistry: true }, { spoofCitation: true }, { unexpectedTool: true },
  ]) {
    const provider = createBmaProvider(config, async () => {}, fakeBma(options));
    const view = await createSupervisor(provider).investigate(input);
    assert.equal(view.status, 'blocked');
    assert.equal(view.recommendation?.disposition, 'ask_for_evidence');
  }
});

test('rejects out-of-scenario input and reuse of the workload Runtime before contacting AWS', async () => {
  assert.throws(() => loadBmaConfig({ ...fixtureEnv, RUNOPS_TEST_RUNTIME_ARN: fixtureEnv.RUNOPS_BMA_RUNTIME_ARN }));
  const provider = createBmaProvider(config, async () => {}, async () => assert.fail('Provider called'));
  await assert.rejects(provider.collect({ ...input, question: 'Unapproved input' }), /approved synthetic scenario/);
});

test('proves continuation and actual tool items across two distinct turns of one session', async () => {
  const turns: string[] = [];
  const provider = createBmaProvider(config, async ({ turnId }) => { if (turnId) turns.push(turnId); }, fakeBma());
  const session = await provider.open(input);
  const proof = await proveTurns(provider, config, session, input);
  assert.deepEqual(turns, ['turn-1', 'turn-2']);
  assert.deepEqual(proof.receipt.toolResults, { registry: 'invoked', cloudwatch: 'invoked', knowledge: 'invoked' });
  assert.equal(proof.receipt.backendReadBack, 'pending');
  assert.equal(proof.receipt.knowledgeRevisionPresent, true);
});

test('a completed follow-up without the earlier token does not establish continuity', async () => {
  const provider = createBmaProvider(config, async () => {}, fakeBma({ loseContinuity: true }));
  await assert.rejects(proveTurns(provider, config, await provider.open(input), input), /multi-turn continuity/);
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
