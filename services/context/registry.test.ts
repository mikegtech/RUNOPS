import { deepStrictEqual, strictEqual } from 'node:assert';
import { test } from 'node:test';
import { assessRegistry, readBoundRegistry } from './registry.js';
import type { RegistryBinding } from './registry.js';

const account = '0'.repeat(12);
const binding: RegistryBinding = {
  registryArn: `arn:aws:agent-registry:us-east-1:${account}:registry/RunOpsReg001`,
  runtimeArn: `arn:aws:bedrock-agentcore:us-east-1:${account}:runtime/synthetic-target`,
  recordId: 'runopsRecord',
};
const registry = {
  registryArn: binding.registryArn,
  status: 'READY',
  autoDetection: { configuration: { enabled: true, scope: 'ACCOUNT' }, status: 'ACTIVE' },
};
const record = {
  registryArn: binding.registryArn,
  recordId: binding.recordId,
  recordType: 'AGENT',
  createdByAutoDetection: true,
  provenance: [{
    relation: 'DETECTED_FROM',
    sourceId: binding.runtimeArn,
    sourceType: 'AWS::BedrockAgentCore::Runtime',
  }],
  quarantineReason: 'synthetic private reason',
};
const runtimeFacts = {
  provider: 'aws-agent-registry',
  recordType: 'AGENT',
  runtime: 'agentcore-runtime',
  owner: 'bound-account',
  provenance: 'auto-detected-runtime',
};

test('projects eligible Registry and discovery evidence without private fields', () => {
  const discovery = { registryRecords: [record], errors: [] };
  deepStrictEqual(assessRegistry(binding, registry, record, discovery), {
    status: 'observed',
    observation: {
      ...runtimeFacts,
      eligibility: 'eligible',
      quarantineStatus: 'not_reported',
      discoverability: 'visible',
    },
  });
});

test('manual records are ineligible even with matching-looking provenance', () => {
  const manual = { ...record, createdByAutoDetection: false };
  const result = assessRegistry(binding, registry, manual);
  strictEqual(result.status === 'observed' && result.observation.eligibility, 'ineligible');
});

test('requires a single provenance entry and explicit auto-detection status', () => {
  for (const incomplete of [
    { ...record, provenance: [] },
    { ...record, provenance: [...record.provenance, ...record.provenance] },
    { ...record, createdByAutoDetection: undefined },
  ]) {
    const result = assessRegistry(binding, registry, incomplete);
    strictEqual(result.status === 'observed' && result.observation.eligibility, 'unverified');
  }
});

test('rejects a different record and a different Runtime source', () => {
  const other = [
    { ...record, recordId: 'otherRecord1' },
    { ...record, provenance: [{ ...record.provenance[0], sourceId: `${binding.runtimeArn}-other` }] },
  ];
  for (const candidate of other) {
    deepStrictEqual(assessRegistry(binding, registry, candidate), {
      status: 'unavailable',
      reason: 'scope_mismatch',
    });
  }
});

test('rejects bindings outside the account and Region', () => {
  for (const runtimeArn of [
    binding.runtimeArn.replace(account, '1'.repeat(12)),
    binding.runtimeArn.replace('us-east-1', 'us-west-2'),
  ]) {
    deepStrictEqual(assessRegistry({ ...binding, runtimeArn }, registry, record), {
      status: 'unavailable',
      reason: 'scope_mismatch',
    });
  }
});

test('requires active account-scoped detection and an AGENT record', () => {
  const inactive = { ...registry, autoDetection: { ...registry.autoDetection, status: 'INACTIVE' } };
  const organizations = {
    ...registry,
    autoDetection: { ...registry.autoDetection, configuration: { enabled: true, scope: 'ORGANIZATION' } },
  };
  const mcp = { ...record, recordType: 'MCP' };
  const actual = [
    assessRegistry(binding, inactive, record),
    assessRegistry(binding, organizations, record),
    assessRegistry(binding, registry, mcp),
  ].map(result => result.status === 'observed' && result.observation.eligibility);
  deepStrictEqual(actual, ['ineligible', 'unverified', 'ineligible']);
});

test('distinguishes exact discovery absence, denial, and an unrelated record', () => {
  const quarantined = { ...record, quarantineStatus: 'QUARANTINED' };
  const missing = { registryId: binding.registryArn, recordId: binding.recordId, errorCode: 'RESOURCE_NOT_FOUND' };
  const denied = { ...missing, errorCode: 'ACCESS_DENIED' };
  const unrelated = { ...record, recordId: 'otherRecord1' };
  const checks = [
    { registryRecords: [], errors: [missing] },
    { registryRecords: [], errors: [denied] },
    { registryRecords: [unrelated], errors: [] },
  ];
  const expected = ['not_returned', 'unverified', 'unverified'];
  checks.forEach((discovery, index) => {
    deepStrictEqual(assessRegistry(binding, registry, quarantined, discovery), {
      status: 'observed',
      observation: {
        ...runtimeFacts,
        eligibility: 'eligible',
        quarantineStatus: 'quarantined',
        discoverability: expected[index],
      },
    });
  });
});

test('preserves in-progress and unknown quarantine states', () => {
  const statuses = ['QUARANTINING', 'UNQUARANTINING', 'NEW_PROVIDER_STATUS'];
  const actual = statuses.map(status => {
    const result = assessRegistry(binding, registry, { ...record, quarantineStatus: status });
    return result.status === 'observed' && result.observation.quarantineStatus;
  });
  deepStrictEqual(actual, ['quarantining', 'reinstating', 'unknown']);
});

test('the scoped reader fetches only the expected Registry and exact record', async () => {
  const requests: unknown[] = [];
  const result = await readBoundRegistry(binding, {
    getRegistry: async input => {
      requests.push(input);
      return { value: registry, requestId: 'private-registry-request' };
    },
    getRegistryRecord: async input => {
      requests.push(input);
      return { value: record, requestId: 'private-record-request' };
    },
    batchGetDiscoverableRecord: async input => {
      requests.push(input);
      return { value: { registryRecords: [record], errors: [] }, requestId: 'private-discovery-request' };
    },
  });
  deepStrictEqual(requests, [
    { registryId: binding.registryArn },
    { registryId: binding.registryArn, recordId: binding.recordId },
    { entries: [{ registryId: binding.registryArn, recordIds: [binding.recordId] }] },
  ]);
  strictEqual(result.status === 'observed' && result.observation.discoverability, 'visible');
});

test('the scoped reader rejects an unbound Runtime without a source call', async () => {
  const forbidden = async (): Promise<never> => { throw new Error('unexpected provider call'); };
  const result = await readBoundRegistry({ ...binding, runtimeArn: '' }, {
    getRegistry: forbidden,
    getRegistryRecord: forbidden,
    batchGetDiscoverableRecord: forbidden,
  });
  deepStrictEqual(result, { status: 'unavailable', reason: 'scope_mismatch' });
});
