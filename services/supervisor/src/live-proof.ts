import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { object, signedRequest } from './aws-http.js';
import { createBmaProvider } from './bma.js';
import { connectorLabel, loadBmaConfig, mantle, region, validateScenario } from './bma-config.js';
import { verifyGatewayCatalog } from './gateway.js';
import { proveTurns } from './proof.js';
import { supervisorQuestion } from './supervisor.js';

async function main() {
  const [approval, action, receiptName] = process.argv.slice(2);
  if (approval !== '--approved-live-run' ||
      (action !== 'prepare' && action !== 'run') ||
      !receiptName || !/^[a-z0-9_-]{1,64}$/.test(receiptName)) {
    throw new Error('Use --approved-live-run prepare|run <new-private-receipt-name> after owner approval.');
  }

  const config = loadBmaConfig(process.env);
  const input = {
    investigationId: process.env.RUNOPS_PROOF_INVESTIGATION_ID ?? '',
    targetRef: config.targetRef,
    question: supervisorQuestion,
  };
  validateScenario(input, config);
  const evidenceDir = fileURLToPath(new URL('../../../private-evidence/', import.meta.url));
  const prefix = resolve(evidenceDir, `supervisor-${receiptName}`);
  const persist = { flag: 'wx', mode: 0o600 } as const;
  const request = signedRequest('bedrock-mantle', region);
  let recordedTurns = 0;
  const provider = createBmaProvider(config, async receipt => {
    const suffix = receipt.turnId ? `-turn-${++recordedTurns}` : '-session';
    await writeFile(`${prefix}${suffix}.json`, JSON.stringify(receipt), persist);
  }, request);

  if (action === 'prepare') {
    await verifyGatewayCatalog(process.env.RUNOPS_READ_GATEWAY_URL ?? '', config);
    await writeFile(`${prefix}-prepare-started`, '', persist);
    await provider.open(input);
    console.log(JSON.stringify({ gatewayCatalog: 'verified', protocol: '2025-03-26', bmaSession: 'configured' }));
    return;
  }

  const receipt = object(JSON.parse(await readFile(`${prefix}-session.json`, 'utf8')));
  const sessionId = receipt?.sessionId;
  if (typeof sessionId !== 'string' || receipt?.investigationId !== input.investigationId ||
      receipt.targetRef !== input.targetRef) {
    throw new Error('The private receipt does not match the approved investigation.');
  }
  const sessionUrl = new URL(`/openai/v1/agents/sessions/${encodeURIComponent(sessionId)}`, mantle);
  const session = object(await (await request('GET', sessionUrl)).json());
  const tools = object(session?.agent)?.tools;
  const connector = Array.isArray(tools) && tools.length === 1 ? object(tools[0]) : undefined;
  if (object(session?.environment)?.runtime_arn !== config.runtimeArn || session?.role_arn !== config.sessionRoleArn ||
      connector?.type !== 'mcp' || connector.server_label !== connectorLabel || connector.connector_id !== config.gatewayArn ||
      session?.id !== sessionId || session.status !== 'idle') {
    throw new Error('The prepared session is unavailable or its dedicated configuration cannot be verified.');
  }

  await writeFile(`${prefix}-run-started`, '', persist);
  const proof = await proveTurns(provider, config, sessionId, input);
  await writeFile(`${prefix}-read-back.json`, JSON.stringify({
    investigationId: input.investigationId,
    citations: proof.view.evidence.map(({ evidenceId, source, sourceRevision }) => ({ evidenceId, source, sourceRevision })),
  }), persist);
  console.log(JSON.stringify(proof.receipt));
}

main().catch(() => {
  console.error('Supervisor proof did not complete. Check the approved configuration and private receipts before retrying.');
  process.exitCode = 1;
});
