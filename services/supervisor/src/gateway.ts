import { eventStream, json, object, signedRequest } from './aws-http.js';
import type { AwsRequest } from './aws-http.js';
import { mcpVersion, region } from './bma-config.js';
import type { BmaConfig } from './bma-config.js';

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
