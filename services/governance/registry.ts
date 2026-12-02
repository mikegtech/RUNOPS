import { AsyncLocalStorage } from 'node:async_hooks';
import type { ControlPlan, WorkloadState } from '../../packages/contracts/src/index.ts';

export interface DedicatedTarget {
  targetRef: string;
  accountId: string;
  region: string;
  registryArn: string;
  recordId: string;
  runtimeArn: string;
  supervisorRuntimeArn: string;
}

interface RegistryKey {
  registryId: string;
  recordId: string;
}

interface RequestOptions {
  abortSignal: AbortSignal;
}

interface ProviderMetadata {
  $metadata?: { requestId?: string; httpStatusCode?: number };
}

/** The relevant projections of the AWS SDK v3 AgentRegistryControl methods. */
export interface RegistryReader {
  getRegistry(input: Pick<RegistryKey, 'registryId'>, options: RequestOptions): Promise<{
    registryArn?: string;
    status?: string;
    autoDetection?: { status?: string; configuration?: { enabled?: boolean; scope?: string } };
  }>;
  getRegistryRecord(input: RegistryKey, options: RequestOptions): Promise<ProviderMetadata & {
    registryArn?: string;
    recordArn?: string;
    recordId?: string;
    recordVersion?: string;
    recordType?: string;
    createdByAutoDetection?: boolean;
    provenance?: readonly { relation?: string; sourceType?: string; sourceId?: string }[];
    quarantineStatus?: string;
  }>;
}

export interface RegistryWriter {
  config: {
    region: () => Promise<string>;
    maxAttempts: () => Promise<number>;
    requestHandler: object;
  };
  quarantineRegisteredWorkload(
    input: RegistryKey & { reason: string },
    options: RequestOptions,
  ): Promise<ProviderMetadata>;
  unquarantineRegisteredWorkload(input: RegistryKey, options: RequestOptions): Promise<ProviderMetadata>;
}

export type RegistryObservation =
  | { eligible: false }
  | {
    eligible: true;
    state: Exclude<WorkloadState, 'unknown'>;
    recordVersion: string;
    providerRequestId?: string;
  };

export type DispatchResult = {
  outcome: 'accepted' | 'rejected' | 'uncertain' | 'not-dispatched' | 'expired';
  providerRequestId?: string;
};

interface DispatchDeadline {
  expiresAt: number;
  now: () => number;
}

interface DispatchAttempt extends DispatchDeadline {
  transport: object;
  signal: AbortSignal;
  handedOff: boolean;
  expired: boolean;
  finished: boolean;
}

const dispatchAttempts = new AsyncLocalStorage<DispatchAttempt>();
const guardedTransports = new WeakSet<object>();

/** Install this as the dedicated Registry writer's SDK requestHandler. */
export function guardRegistryTransport<Transport extends object, Args extends unknown[], Result>(
  transport: Transport & { handle(...args: Args): Result },
): Transport & { handle(...args: Args): Result } {
  function handle(...args: Args): Result {
    const attempt = dispatchAttempts.getStore();
    if (!attempt || attempt.transport !== guarded || attempt.handedOff || attempt.finished || attempt.expired) {
      throw new Error('Registry transport requires an active, unused dispatch attempt.');
    }
    attempt.signal.throwIfAborted();
    if (attempt.now() >= attempt.expiresAt) {
      attempt.expired = true;
      throw new Error('Approval expired before Registry transport handoff.');
    }
    attempt.handedOff = true;
    return transport.handle(...args);
  }

  const guarded = new Proxy(transport, {
    get(target, key) {
      if (key === 'handle') return handle;
      const property: unknown = Reflect.get(target, key, target);
      return typeof property === 'function' ? property.bind(target) : property;
    },
  });
  guardedTransports.add(guarded);
  return guarded;
}

const explicitRejections = new Map([
  ['AccessDeniedException', 403],
  ['ConflictException', 409],
  ['ResourceNotFoundException', 404],
  ['ThrottlingException', 429],
  ['ValidationException', 400],
]);

function registryState(status: string | undefined): Exclude<WorkloadState, 'unknown'> | undefined {
  switch (status) {
    case undefined: return 'invocable';
    case 'QUARANTINING': return 'quarantining';
    case 'QUARANTINED': return 'quarantined';
    case 'UNQUARANTINING': return 'reinstating';
    default: return undefined;
  }
}

export async function bindRegistry(
  configuredTarget: DedicatedTarget,
  reader: RegistryReader,
  writer: RegistryWriter,
) {
  if (Object.is(reader, writer)) throw new Error('Use separate Registry read and write clients.');
  const target = { ...configuredTarget };
  const registry = /^arn:(aws(?:-[a-z0-9-]+)?):agent-registry:([a-z0-9-]+):(\d{12}):registry\/[A-Za-z0-9]{12,16}$/
    .exec(target.registryArn);
  const runtimePrefix = registry && `arn:${registry[1]}:bedrock-agentcore:${target.region}:${target.accountId}:runtime/`;
  if (
    !registry || !runtimePrefix || registry[2] !== target.region || registry[3] !== target.accountId ||
    !/^[A-Za-z0-9]{12,16}$/.test(target.recordId) ||
    ![target.runtimeArn, target.supervisorRuntimeArn].every((arn) =>
      arn.startsWith(runtimePrefix) && /^[A-Za-z0-9_-]+$/.test(arn.slice(runtimePrefix.length))) ||
    target.runtimeArn === target.supervisorRuntimeArn
  ) {
    throw new Error('Configure an account-scoped Registry record and two separate Runtime ARNs.');
  }
  if (await writer.config.region() !== target.region || await writer.config.maxAttempts() !== 1) {
    throw new Error('Configure the Registry writer for the allowlisted Region with exactly one attempt.');
  }

  const transport = writer.config.requestHandler;
  if (!guardedTransports.has(transport)) {
    throw new Error('Configure the Registry writer with a guarded transport.');
  }

  const key = { registryId: target.registryArn, recordId: target.recordId };
  return {
    async observe(): Promise<RegistryObservation> {
      const options = { abortSignal: AbortSignal.timeout(10_000) };
      const [registry, record] = await Promise.all([
        reader.getRegistry({ registryId: key.registryId }, options),
        reader.getRegistryRecord({ ...key }, options),
      ]);
      const provenance = record.provenance?.[0];
      const state = registryState(record.quarantineStatus);
      if (
        registry.registryArn !== target.registryArn || registry.status !== 'READY' ||
        registry.autoDetection?.configuration?.scope !== 'ACCOUNT' ||
        registry.autoDetection.configuration.enabled !== true || registry.autoDetection.status !== 'ACTIVE' ||
        record.registryArn !== target.registryArn || record.recordId !== target.recordId ||
        record.recordArn !== `${target.registryArn}/record/${target.recordId}` ||
        record.recordType !== 'AGENT' || record.createdByAutoDetection !== true ||
        record.provenance?.length !== 1 || provenance?.relation !== 'DETECTED_FROM' ||
        provenance.sourceType !== 'AWS::BedrockAgentCore::Runtime' || provenance.sourceId !== target.runtimeArn ||
        !record.recordVersion || !state
      ) {
        return { eligible: false };
      }
      return { eligible: true, state, recordVersion: record.recordVersion, providerRequestId: record.$metadata?.requestId };
    },

    async dispatch(operation: ControlPlan['operation'], reason: string, deadline: DispatchDeadline): Promise<DispatchResult> {
      if (operation !== 'quarantine' && operation !== 'reinstate') {
        throw new Error('Unsupported Registry control operation.');
      }
      if (writer.config.requestHandler !== transport) return { outcome: 'not-dispatched' };
      const signal = AbortSignal.timeout(10_000);
      const attempt: DispatchAttempt = { ...deadline, transport, signal, handedOff: false, expired: false, finished: false };
      let result: ProviderMetadata | undefined;
      let error: unknown;
      try {
        result = await dispatchAttempts.run(attempt, () => operation === 'quarantine'
          ? writer.quarantineRegisteredWorkload({ ...key, reason }, { abortSignal: signal })
          : writer.unquarantineRegisteredWorkload({ ...key }, { abortSignal: signal }));
      } catch (failure) {
        error = failure;
      } finally {
        attempt.finished = true;
      }

      if (!attempt.handedOff) {
        return { outcome: attempt.expired || deadline.now() >= deadline.expiresAt ? 'expired' : 'not-dispatched' };
      }
      if (result) {
        return {
          outcome: result.$metadata?.httpStatusCode === 202 ? 'accepted' : 'uncertain',
          providerRequestId: result.$metadata?.requestId,
        };
      }
      const response = error as (ProviderMetadata & { name?: string }) | null;
      const rejectionStatus = explicitRejections.get(response?.name ?? '');
      return {
        outcome: rejectionStatus !== undefined && response?.$metadata?.httpStatusCode === rejectionStatus
          ? 'rejected'
          : 'uncertain',
        providerRequestId: response?.$metadata?.requestId,
      };
    },
  };
}
