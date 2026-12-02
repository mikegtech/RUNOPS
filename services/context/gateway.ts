import { randomUUID } from 'node:crypto';
import { contextTools, runbookTopics } from './contract.js';
import type {
  ContextUnavailableReason, RegistryObservation, RegistryResult, RunbookObservation,
  RunbookResult, RunbookTopic, RuntimeSignalsObservation, RuntimeSignalsResult,
} from './contract.js';
import type { EvidenceRef } from '../../packages/contracts/src/index.js';

type Scope = Pick<RegistryResult, 'investigationId' | 'targetRef'>;
type AuthorizedScope = Scope & {
  operatorRef: string;
  privateSessionRef: string;
  startsAtMs: number;
  expiresAtMs: number;
};

type ReadResult<Observation> =
  | { status: 'observed'; observation: Observation; privateReceipt: unknown }
  | { status: 'unavailable'; reason: ContextUnavailableReason };

type EvidenceEntry = Scope & {
  evidence: EvidenceRef;
  observation: RegistryObservation | RuntimeSignalsObservation | RunbookObservation;
  tool: (typeof contextTools)[keyof typeof contextTools];
  gatewayRequestId: string;
  operatorRef: string;
  privateSessionRef: string;
  privateReceipt: unknown;
};

type GatewayMetadata = Readonly<Record<string, unknown>>;

type GatewayDependencies = {
  gatewayId: string;
  targetId: string;
  targetName: string;
  // Resolve scope from trusted ingress or the fixed lab lease. Tool arguments provide no authorization.
  authorizeScope: (metadata: GatewayMetadata) => Promise<AuthorizedScope | null>;
  inspectRegistry: (scope: Scope) => Promise<ReadResult<RegistryObservation>>;
  readRuntimeSignals: (scope: Scope) => Promise<ReadResult<RuntimeSignalsObservation>>;
  readApprovedRunbook: (
    scope: Scope,
    topic: RunbookTopic,
  ) => Promise<ReadResult<RunbookObservation & { sourceRevision: string }>>;
  // Resolve after the private ledger durably writes the entry.
  appendEvidence: (entry: EvidenceEntry) => Promise<void>;
};

type LambdaContext = { clientContext?: { custom?: GatewayMetadata } };
type ToolResult = RegistryResult | RuntimeSignalsResult | RunbookResult;

const toolDescriptions = {
  [contextTools.registry]: 'Read Registry evidence for the bound Runtime.',
  [contextTools.signals]: 'Read aggregate CloudWatch signals for the bound Runtime.',
  [contextTools.runbook]: 'Read an approved runbook for the bound Runtime.',
};

export const gatewayToolDefinitions = Object.values(contextTools).map(name => ({
  name,
  description: toolDescriptions[name],
  inputSchema: {
    type: 'object',
    properties: {
      investigationId: { type: 'string' },
      ...(name === contextTools.runbook
        ? { topic: { type: 'string', description: 'runtime-degradation or verification-gap' } }
        : {}),
    },
    required: name === contextTools.runbook ? ['investigationId', 'topic'] : ['investigationId'],
  },
}));

function parseArguments(event: unknown, requiresTopic: boolean) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  const args = event as Record<string, unknown>;
  if (!Object.hasOwn(args, 'investigationId') || typeof args.investigationId !== 'string' ||
      !args.investigationId || Object.keys(args).length !== (requiresTopic ? 2 : 1)) {
    return null;
  }
  if (!requiresTopic) return { investigationId: args.investigationId };
  const topic = runbookTopics.find(candidate => candidate === args.topic);
  return Object.hasOwn(args, 'topic') && topic ? { investigationId: args.investigationId, topic } : null;
}

export function createGatewayHandler(dependencies: GatewayDependencies) {
  return async (event: unknown, context: LambdaContext): Promise<ToolResult> => {
    const metadata = context.clientContext?.custom;
    const tool = Object.values(contextTools).find(name =>
      metadata?.bedrockAgentCoreToolName === `${dependencies.targetName}___${name}`);
    const requestId = metadata?.bedrockAgentCoreAwsRequestId;
    const args = tool && parseArguments(event, tool === contextTools.runbook);
    if (!metadata || metadata.bedrockAgentCoreGatewayId !== dependencies.gatewayId ||
        metadata.bedrockAgentCoreTargetId !== dependencies.targetId ||
        typeof requestId !== 'string' || !requestId || !tool || !args) {
      throw new Error('ACCESS_DENIED');
    }

    let authorized: AuthorizedScope | null;
    try {
      authorized = await dependencies.authorizeScope(metadata);
    } catch {
      throw new Error('ACCESS_DENIED');
    }
    const now = Date.now();
    if (!authorized || authorized.investigationId !== args.investigationId ||
        !authorized.targetRef || !authorized.operatorRef || !authorized.privateSessionRef ||
        !Number.isSafeInteger(authorized.startsAtMs) || !Number.isSafeInteger(authorized.expiresAtMs) ||
        authorized.startsAtMs > now || now >= authorized.expiresAtMs) {
      throw new Error('ACCESS_DENIED');
    }
    const scope: Scope = { investigationId: authorized.investigationId, targetRef: authorized.targetRef };
    const ledgerScope = {
      ...scope, tool, gatewayRequestId: requestId,
      operatorRef: authorized.operatorRef, privateSessionRef: authorized.privateSessionRef,
    };
    const unavailable = (reason: ContextUnavailableReason) => (
      { ...scope, status: 'unavailable' as const, reason }
    );

    async function persist<Observation extends EvidenceEntry['observation'],
      Source extends Pick<EvidenceRef, 'source' | 'summary' | 'sourceRevision'>>(
      observation: Observation,
      source: Source,
      privateReceipt: unknown,
    ) {
      const evidence = { ...source, evidenceId: randomUUID(), observedAt: new Date().toISOString() };
      await dependencies.appendEvidence({ ...ledgerScope, evidence, observation, privateReceipt });
      return { ...scope, status: 'observed' as const, observation, evidence };
    }

    try {
      switch (tool) {
        case contextTools.registry: {
          const read = await dependencies.inspectRegistry(scope);
          if (read.status === 'unavailable') return unavailable(read.reason);
          const { provider, recordType, runtime, owner, provenance, eligibility, quarantineStatus, discoverability } =
            read.observation;
          return await persist(
            { provider, recordType, runtime, owner, provenance, eligibility, quarantineStatus, discoverability },
            { source: 'registry' as const, summary: 'Read the bound Registry record.' },
            read.privateReceipt,
          );
        }
        case contextTools.signals: {
          const read = await dependencies.readRuntimeSignals(scope);
          if (read.status === 'unavailable') return unavailable(read.reason);
          const { windowStart, windowEnd, invocations, errors, throttles, recordedProbe } = read.observation;
          const probe = recordedProbe && {
            kind: recordedProbe.kind, outcome: recordedProbe.outcome, httpStatus: recordedProbe.httpStatus,
            runtimeVersion: recordedProbe.runtimeVersion, stopVerified: recordedProbe.stopVerified,
          };
          return await persist(
            { windowStart, windowEnd, invocations, errors, throttles, ...(probe && { recordedProbe: probe }) },
            {
              source: 'cloudwatch' as const,
              summary: probe?.outcome === 'healthy' ? 'Recorded Runtime health probe returned HTTP 200.' :
                probe ? 'Recorded Runtime controlled invalid-operation probe returned HTTP 424.' :
                  'Read aggregate signals for the bound Runtime.',
            },
            read.privateReceipt,
          );
        }
        case contextTools.runbook: {
          if (!args.topic) return unavailable('runbook_unapproved');
          const read = await dependencies.readApprovedRunbook(scope, args.topic);
          if (read.status === 'unavailable') return unavailable(read.reason);
          const { topic, title, steps, sourceRevision } = read.observation;
          if (topic !== args.topic || !new RegExp(`^${topic}-r[1-9][0-9]*$`).test(sourceRevision)) {
            return unavailable('runbook_unapproved');
          }
          return await persist(
            { topic, title, steps },
            { source: 'knowledge' as const, summary: 'Read an approved runbook revision.', sourceRevision },
            read.privateReceipt,
          );
        }
      }
    } catch {
      return unavailable('source_unavailable');
    }
  };
}
