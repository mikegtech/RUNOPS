import type { RegistryObservation } from './contract.js';

// The server resolves this binding from approved configuration after authorizing the
// supervisor's session. Never populate it using Gateway tool arguments.
export type RegistryBinding = {
  registryArn: string;
  recordId: string;
  runtimeArn: string;
};

type RegistrySnapshot = {
  registryArn?: string;
  status?: string;
  autoDetection?: {
    configuration?: { enabled?: boolean; scope?: string };
    status?: string;
  };
};

type RecordIdentity = {
  registryArn?: string;
  recordId?: string;
  recordType?: string;
};

type RecordSnapshot = RecordIdentity & {
  createdByAutoDetection?: boolean;
  provenance?: readonly { relation?: string; sourceType?: string; sourceId?: string }[];
  quarantineStatus?: string;
};

type DiscoverySnapshot = {
  registryRecords: readonly RecordIdentity[];
  errors: readonly { registryId?: string; recordId?: string; errorCode?: string }[];
};

type RegistryAssessment =
  | { status: 'observed'; observation: RegistryObservation }
  | { status: 'unavailable'; reason: 'scope_mismatch' };

function sameRecord(record: RecordIdentity, binding: RegistryBinding): boolean {
  return record.registryArn === binding.registryArn && record.recordId === binding.recordId;
}

function accountScopeMatches(binding: RegistryBinding): boolean {
  const registry = /^arn:aws:agent-registry:us-east-1:([0-9]{12}):registry\/[A-Za-z0-9]{12,16}$/.exec(
    binding.registryArn,
  );
  const runtime = /^arn:aws:bedrock-agentcore:us-east-1:([0-9]{12}):runtime\/[A-Za-z0-9_-]+$/.exec(
    binding.runtimeArn,
  );
  return Boolean(registry && runtime && registry[1] === runtime[1] &&
    /^[A-Za-z0-9]{12}$/.test(binding.recordId));
}

function discoveryStatus(
  snapshot: DiscoverySnapshot | undefined,
  binding: RegistryBinding,
): RegistryObservation['discoverability'] {
  if (!snapshot) return 'unverified';
  const [record] = snapshot.registryRecords;
  if (snapshot.errors.length === 0 && snapshot.registryRecords.length === 1 &&
      record && sameRecord(record, binding)) {
    return 'visible';
  }
  const [error] = snapshot.errors;
  if (snapshot.registryRecords.length === 0 && snapshot.errors.length === 1 &&
      error?.errorCode === 'RESOURCE_NOT_FOUND' && error.registryId === binding.registryArn &&
      error.recordId === binding.recordId) {
    return 'not_returned';
  }
  return 'unverified';
}

function quarantineStatus(status: string | undefined): RegistryObservation['quarantineStatus'] {
  switch (status) {
    case 'QUARANTINING': return 'quarantining';
    case 'QUARANTINED': return 'quarantined';
    case 'UNQUARANTINING': return 'reinstating';
    case undefined: return 'not_reported';
    default: return 'unknown';
  }
}

export function assessRegistry(
  binding: RegistryBinding,
  registry: RegistrySnapshot,
  record: RecordSnapshot,
  discovery?: DiscoverySnapshot,
): RegistryAssessment {
  if (!accountScopeMatches(binding) || registry.registryArn !== binding.registryArn ||
      !sameRecord(record, binding)) {
    return { status: 'unavailable', reason: 'scope_mismatch' };
  }

  const autoDetection = registry.autoDetection;
  const provenance = record.provenance?.[0];
  const matchingRuntime = record.provenance?.length === 1 &&
    provenance?.relation === 'DETECTED_FROM' &&
    provenance.sourceType === 'AWS::BedrockAgentCore::Runtime' &&
    provenance.sourceId === binding.runtimeArn;
  const eligible = registry.status === 'READY' && autoDetection?.status === 'ACTIVE' &&
    autoDetection.configuration?.scope === 'ACCOUNT' &&
    autoDetection.configuration.enabled === true && record.recordType === 'AGENT' &&
    record.createdByAutoDetection === true && matchingRuntime;

  if (provenance?.sourceId && provenance.sourceId !== binding.runtimeArn) {
    return { status: 'unavailable', reason: 'scope_mismatch' };
  }

  const ineligible = record.createdByAutoDetection === false ||
    (record.recordType !== undefined && record.recordType !== 'AGENT') ||
    (provenance?.sourceType !== undefined && provenance.sourceType !== 'AWS::BedrockAgentCore::Runtime') ||
    autoDetection?.configuration?.enabled === false || autoDetection?.status === 'INACTIVE';

  return {
    status: 'observed',
    observation: {
      eligibility: eligible ? 'eligible' : ineligible ? 'ineligible' : 'unverified',
      quarantineStatus: quarantineStatus(record.quarantineStatus),
      discoverability: discoveryStatus(discovery, binding),
    },
  };
}
