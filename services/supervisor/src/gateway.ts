import { eventStream, json, object, signedRequest } from './aws-http.js';
import type { AwsRequest } from './aws-http.js';
import { mcpVersion, region } from './bma-config.js';
import type { BmaConfig } from './bma-config.js';
import type { EvidenceSource } from '../../../packages/contracts/src/index.js';
import { sources } from './supervisor.js';
import {
  BedrockAgentCoreControlClient,
  GetGatewayCommand,
  GetGatewayTargetCommand,
  paginateListGatewayTargets,
} from '@aws-sdk/client-bedrock-agentcore-control';
import type { ToolDefinition } from '@aws-sdk/client-bedrock-agentcore-control';

export function loadGatewayTargetPin(env: NodeJS.ProcessEnv, config: BmaConfig) {
  const targetId = env.RUNOPS_CONTEXT_GATEWAY_TARGET_ID ?? '';
  const lambdaArn = env.RUNOPS_CONTEXT_LAMBDA_ARN ?? '';
  const account = config.gatewayArn.split(':')[4];
  const prefix = `arn:aws:lambda:${region}:${account}:function:`;
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(targetId) || !lambdaArn.startsWith(prefix) ||
      !/^runops[-_][a-zA-Z0-9_-]+(?::[a-zA-Z0-9_-]+)?$/i.test(lambdaArn.slice(prefix.length))) {
    throw new Error('Pin the approved Context Lambda and exact Gateway target.');
  }
  return { targetId, lambdaArn };
}

function matchesArguments(tool: ToolDefinition, source: EvidenceSource) {
  const args = source === 'knowledge' ? ['investigationId', 'topic'] : ['investigationId'];
  const schema = tool.inputSchema;
  const properties = schema?.properties;
  return schema?.type === 'object' && properties && schema.required?.length === args.length &&
    Object.keys(properties).length === args.length &&
    args.every(name => properties[name]?.type === 'string' && schema.required?.includes(name));
}

export async function verifyGatewayConfiguration(
  config: BmaConfig,
  pin: ReturnType<typeof loadGatewayTargetPin>,
  client = new BedrockAgentCoreControlClient({ region }),
) {
  const gatewayIdentifier = config.gatewayArn.split('/')[1];
  const gateway = await client.send(new GetGatewayCommand({ gatewayIdentifier }));
  const versions = gateway.protocolConfiguration?.mcp?.supportedVersions;
  if (gateway.gatewayArn !== config.gatewayArn || gateway.status !== 'READY' || gateway.authorizerType !== 'AWS_IAM' ||
      versions?.length !== 1 || versions[0] !== mcpVersion) {
    throw new Error('The dedicated IAM Gateway and MCP version could not be verified.');
  }
  const targets = [];
  for await (const page of paginateListGatewayTargets({ client }, { gatewayIdentifier })) {
    targets.push(...(page.items ?? []));
    if (targets.length > 1) throw new Error('The dedicated Gateway exposes an unexpected target.');
  }
  const [selected] = targets;
  if (selected?.targetId !== pin.targetId || selected.status !== 'READY') {
    throw new Error('The dedicated Context target does not match the approved pin.');
  }

  const target = await client.send(new GetGatewayTargetCommand({
    gatewayIdentifier,
    targetId: selected.targetId,
  }));
  const lambda = target.targetConfiguration?.mcp?.lambda;
  const tools = lambda?.toolSchema?.inlinePayload;
  const expected = new Map(sources.map(source => [config.tools[source], source]));
  if (target.targetId !== pin.targetId || !target.name || lambda?.lambdaArn !== pin.lambdaArn ||
      tools?.length !== expected.size || tools.some(tool => {
        const name = `${target.name}___${tool.name}`;
        const source = expected.get(name);
        return !source || !matchesArguments(tool, source) || !expected.delete(name);
      })) {
    throw new Error('The dedicated Gateway exposes an unexpected tool catalog.');
  }
}

export async function verifyGatewayCatalog(
  endpoint: string,
  config: BmaConfig,
  request: AwsRequest = signedRequest('bedrock-agentcore', region),
) {
  const expectedHost = `${config.gatewayArn.split('/')[1]}.gateway.bedrock-agentcore.${region}.amazonaws.com`;
  const url = new URL(`https://${expectedHost}/mcp`);
  if (endpoint !== url.href) throw new Error('The Gateway endpoint must match the configured connector.');

  const headers: Record<string, string> = {
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': mcpVersion,
  };
  let id = 0;
  async function rpc(method: string, params?: object) {
    const response = await request('POST', url, {
      headers,
      body: { jsonrpc: '2.0', id: ++id, method, params },
    });
    const session = response.headers.get('mcp-session-id');
    if (session) headers['mcp-session-id'] = session;

    let reply: Record<string, unknown> | undefined;
    if (response.headers.get('content-type')?.startsWith('text/event-stream')) {
      const reader = eventStream(response);
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          const event = object(json(value.data));
          if (event?.id === id) {
            reply = event;
            break;
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
    } else {
      reply = object(await response.json());
    }
    const result = object(reply?.result);
    if (reply?.jsonrpc !== '2.0' || reply.id !== id || !result) {
      throw new Error('The Gateway returned no successful MCP result.');
    }
    return result;
  }

  const initialized = await rpc('initialize', {
    protocolVersion: mcpVersion,
    capabilities: {},
    clientInfo: { name: 'runops-supervisor-proof', version: '1.0.0' },
  });
  if (initialized.protocolVersion !== mcpVersion || !object(object(initialized.capabilities)?.tools)) {
    throw new Error('The Gateway did not negotiate MCP 2025-03-26 with tools.');
  }
  const acknowledgement = await request('POST', url, {
    headers,
    body: { jsonrpc: '2.0', method: 'notifications/initialized' },
  });
  await acknowledgement.body?.cancel();

  const remaining = new Set(Object.values(config.tools));
  let cursor: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const result = await rpc('tools/list', cursor ? { cursor } : {});
    if (!Array.isArray(result.tools)) throw new Error('The Gateway returned an invalid tool catalog.');
    for (const tool of result.tools) {
      const name = object(tool)?.name;
      if (typeof name !== 'string' || !remaining.delete(name)) {
        throw new Error('The Gateway catalog contains an unexpected or duplicate tool.');
      }
    }
    if (!result.nextCursor && remaining.size === 0) return;
    if (typeof result.nextCursor !== 'string' || !result.nextCursor || result.nextCursor === cursor) break;
    cursor = result.nextCursor;
  }
  throw new Error('The Gateway catalog did not confirm the three read tools.');
}
