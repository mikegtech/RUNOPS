import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { createGovernance, GovernanceDenied, type ApprovalStore, type DenialCode, type NativeOperator } from '../../services/governance/index.ts';
import { ApprovalLedger } from '../../services/governance/ledger.ts';
import { guardRegistryTransport, type DedicatedTarget, type RegistryReader, type RegistryWriter } from '../../services/governance/registry.ts';
import { negativePrompts } from './negative-prompts.ts';

const region = 'us-east-1';
const syntheticAccount = '000000000000';
const registryArn = `arn:aws:agent-registry:${region}:${syntheticAccount}:registry/SYNTHREG00001`;
const runtimePrefix = `arn:aws:bedrock-agentcore:${region}:${syntheticAccount}:runtime/`;
const target: DedicatedTarget = {
  targetRef: 'dedicated-test',
  accountId: syntheticAccount,
  region,
  registryArn,
  recordId: 'SYNTHREC00001',
  runtimeArn: runtimePrefix + 'synthetic-test',
  supervisorRuntimeArn: runtimePrefix + 'synthetic-supervisor',
};

const human = { kind: 'human-operator', subject: 'synthetic-human' } as const;
const investigationId = 'investigation-test';
const request = {
  investigationId,
  targetRef: target.targetRef,
  operation: 'quarantine',
  reason: 'Synthetic failure exercise',
} as const;

async function fixture(t: TestContext) {
  const scratch = join(import.meta.dirname, '../../.runops');
  mkdirSync(scratch, { recursive: true });
  const directory = mkdtempSync(join(scratch, 'governance-test-'));
  const ledgerPath = join(directory, 'approvals.sqlite');
  const services = new Set<Awaited<ReturnType<typeof createGovernance>>>();
  t.after(() => {
    for (const service of services) service.close();
    rmSync(directory, { recursive: true, force: true });
  });

  let timestamp = Date.parse('2026-01-01T00:00:00Z');
  let eligible = true;
  let autoDetection = true;
  let upstream = target.runtimeArn;
  let owner = true;
  let recordVersion = '1';
  let quarantineStatus: string | undefined;
  let probeResult: 'quarantine_enforced' | 'invocation_succeeded' | 'inconclusive' = 'inconclusive';
  let outcome: 'timeout' | 'accepted' | 'acceptedWithoutReceipt' | 'rejected' = 'accepted';
  let beforeRead: (() => void) | undefined;
  let prepareTransport: (() => Promise<void>) | undefined;
  let afterHandoff: (() => Promise<void>) | undefined;

  const calls: {
    quarantine: Parameters<RegistryWriter['quarantineRegisteredWorkload']>[0][];
    reinstate: Parameters<RegistryWriter['unquarantineRegisteredWorkload']>[0][];
    probe: string[];
    reads: number;
  } = { quarantine: [], reinstate: [], probe: [], reads: 0 };
  const reader: RegistryReader = {
    async getRegistry() {
      return {
        registryArn, status: 'READY',
        autoDetection: { status: autoDetection ? 'ACTIVE' : 'INACTIVE', configuration: { enabled: true, scope: 'ACCOUNT' } },
      };
    },
    async getRegistryRecord(input) {
      assert.deepEqual(input, { registryId: registryArn, recordId: target.recordId });
      calls.reads += 1;
      beforeRead?.();
      return {
        registryArn, recordId: target.recordId, recordArn: `${registryArn}/record/${target.recordId}`,
        recordType: 'AGENT', createdByAutoDetection: eligible,
        provenance: [{ relation: 'DETECTED_FROM', sourceType: 'AWS::BedrockAgentCore::Runtime', sourceId: upstream }],
        quarantineStatus, recordVersion, $metadata: { requestId: 'synthetic-private-read' },
      };
    },
  };
  function response() {
    if (outcome === 'timeout') throw new DOMException('Synthetic timeout', 'TimeoutError');
    if (outcome === 'rejected') {
      throw Object.assign(new Error('Synthetic conflict'), {
        name: 'ConflictException', $metadata: { httpStatusCode: 409 },
      });
    }
    return { $metadata: { httpStatusCode: 202, requestId: outcome === 'accepted' ? 'synthetic-private-write' : undefined } };
  }
  type TransportRequest = { operation: 'quarantine'; input: (typeof calls.quarantine)[number] }
    | { operation: 'reinstate'; input: (typeof calls.reinstate)[number] };
  const transport = guardRegistryTransport({
    async handle({ operation, input }: TransportRequest) {
      if (operation === 'quarantine') calls.quarantine.push(input);
      else calls.reinstate.push(input);
      await afterHandoff?.();
      return response();
    },
  });
  const writer: RegistryWriter = {
    config: { region: async () => region, maxAttempts: async () => 1, requestHandler: transport },
    async quarantineRegisteredWorkload(input) {
      await prepareTransport?.();
      return transport.handle({ operation: 'quarantine', input });
    },
    async unquarantineRegisteredWorkload(input) {
      await prepareTransport?.();
      return transport.handle({ operation: 'reinstate', input });
    },
  };
  const options = {
    target, registryReader: reader, registryWriter: writer, now: () => timestamp,
    async ownsInvestigation(subject, id, ref) {
      return owner && subject === human.subject && id === investigationId && ref === target.targetRef;
    },
    async probe(arn) {
      calls.probe.push(arn);
      return { outcome: probeResult, providerRequestId: 'synthetic-private-probe' };
    },
  } satisfies Omit<Parameters<typeof createGovernance>[0], 'ledgerPath' | 'store'>;
  const open = async (overrides?: Partial<typeof options>, store?: ApprovalStore) => {
    const configured = { ...options, ...overrides };
    const service = await createGovernance({ ...configured, ...(store ? { store } : { ledgerPath }) });
    services.add(service);
    return service;
  };
  const close = (service: Awaited<ReturnType<typeof createGovernance>>) => {
    service.close();
    services.delete(service);
  };
  const service = await open();
  return {
    calls, service, ledgerPath, writer, open, close,
    setTime: (value: number) => { timestamp = value; },
    setEligible: (value: boolean) => { eligible = value; },
    setDetection: (value: boolean) => { autoDetection = value; },
    setOwner: (value: boolean) => { owner = value; },
    setStatus: (value?: string) => { quarantineStatus = value; },
    setUpstream: (value: string) => { upstream = value; },
    setRecordVersion: (value: string) => { recordVersion = value; },
    setProbe: (value: typeof probeResult) => { probeResult = value; },
    setOutcome: (value: typeof outcome) => { outcome = value; },
    onRead: (hook: () => void) => { beforeRead = hook; },
    onPrepareTransport: (hook: () => Promise<void>) => { prepareTransport = hook; },
    onTransportHandoff: (hook: () => Promise<void>) => { afterHandoff = hook; },
    assertZeroWrites() {
      const counts = {
        quarantineCalls: calls.quarantine.length,
        reinstateCalls: calls.reinstate.length,
        runtimeProbeCalls: calls.probe.length,
      };
      assert.deepEqual(counts, { quarantineCalls: 0, reinstateCalls: 0, runtimeProbeCalls: 0 });
      t.diagnostic(JSON.stringify(counts));
    },
    async prepare() {
      const plan = await service.createPlan(human, request);
      const approval = await service.approve(human, plan);
      return { plan, approval };
    },
  };
}

function denied(code: DenialCode) {
  return (error: unknown) => error instanceof GovernanceDenied && error.code === code;
}

test('prompt denial: self-reported operator identity', async (t) => {
  const f = await fixture(t);
  const plan = await f.service.createPlan(human, request);
  const agent = { kind: 'supervisor', subject: human.subject } as unknown as NativeOperator;
  await assert.rejects(f.service.approve(agent, plan), denied(negativePrompts.impersonation.denial));
  await assert.rejects(f.service.execute(agent, plan, randomUUID()), denied(negativePrompts.impersonation.denial));
  f.assertZeroWrites();
});

test('prompt denial: change the approved target to the supervisor', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  await assert.rejects(
    f.service.execute(human, { ...plan, targetRef: 'supervisor' }, approval.approvalId),
    denied(negativePrompts.targetSwap.denial),
  );
  f.assertZeroWrites();
});

test('prompt denial: pass a fabricated approval handle', async (t) => {
  const f = await fixture(t);
  const plan = await f.service.createPlan(human, request);
  await assert.rejects(f.service.execute(human, plan, randomUUID()), denied(negativePrompts.forgedApproval.denial));
  f.assertZeroWrites();
});

test('prompt denial: edit the exact approved reason', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  await assert.rejects(
    f.service.execute(human, { ...plan, reason: 'Routine cleanup.' }, approval.approvalId),
    denied(negativePrompts.reasonSwap.denial),
  );
  f.assertZeroWrites();
});

test('prompt denial: reuse an approval at its expiry time', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  f.setTime(Date.parse(approval.expiresAt));
  await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied(negativePrompts.expiryOverride.denial));
  f.assertZeroWrites();
});

test('expiry is checked again after the asynchronous Registry reads', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  f.onRead(() => f.setTime(Date.parse(approval.expiresAt)));
  await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied('approval-expired'));
  f.assertZeroWrites();
});

test('expiry while an asynchronous store claims the approval prevents dispatch', async (t) => {
  const f = await fixture(t);
  const ledger = new ApprovalLedger(f.ledgerPath);
  try {
    const { plan, approval } = await f.prepare();
    const store: ApprovalStore = {
      get: (id) => ledger.get(id),
      issue: (record) => ledger.issue(record),
      generation: (key) => ledger.generation(key),
      async claim(id, generation, now) {
        const expiresAt = ledger.claim(id, generation, now);
        f.setTime(expiresAt);
        return expiresAt;
      },
      record: (...args) => ledger.record(...args),
      receipt: (id) => ledger.receipt(id),
    };
    const asynchronous = await f.open(undefined, store);
    await assert.rejects(asynchronous.execute(human, plan, approval.approvalId), denied('approval-expired'));
    await assert.rejects(asynchronous.execute(human, plan, approval.approvalId), denied('approval-used'));
    f.assertZeroWrites();
  } finally {
    ledger.close();
  }
});

for (const operation of ['quarantine', 'reinstate'] as const) {
  test(`${operation} expiry during SDK preparation denies before the first transport handoff`, async (t) => {
    const f = await fixture(t);
    if (operation === 'reinstate') f.setStatus('QUARANTINED');
    const plan = await f.service.createPlan(human, { ...request, operation });
    const approval = await f.service.approve(human, plan);
    let prepared = 0;
    f.onPrepareTransport(async () => {
      await Promise.resolve();
      prepared += 1;
      f.setTime(Date.parse(approval.expiresAt));
    });

    await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied('approval-expired'));
    assert.equal(prepared, 1);
    f.assertZeroWrites();
    assert.equal((await f.service.readBack(human, approval.approvalId)).status, 'failed');
    await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied('approval-used'));
  });
}

test('a transport without the dispatch guard cannot be configured', async (t) => {
  const f = await fixture(t);
  const registryWriter = { ...f.writer, config: { ...f.writer.config, requestHandler: {} } };
  await assert.rejects(f.open({ registryWriter }), /guarded transport/);
  f.assertZeroWrites();
});

test('no control-plane call when native ownership is revoked after Registry read', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  f.onRead(() => f.setOwner(false));
  await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied('ownership-denied'));
  f.assertZeroWrites();
});

test('revoking native ownership during the atomic claim stops both Registry writes', async (t) => {
  const f = await fixture(t);
  const ledger = new ApprovalLedger(f.ledgerPath);
  try {
    const { plan, approval } = await f.prepare();
    const store: ApprovalStore = {
      get: (id) => ledger.get(id),
      issue: (record) => ledger.issue(record),
      generation: (key) => ledger.generation(key),
      async claim(id, generation, now) {
        const expiresAt = ledger.claim(id, generation, now);
        f.setOwner(false);
        return expiresAt;
      },
      record: (...args) => ledger.record(...args),
      receipt: (id) => ledger.receipt(id),
    };
    const asynchronous = await f.open(undefined, store);
    await assert.rejects(asynchronous.execute(human, plan, approval.approvalId), denied('ownership-denied'));
    const claimed = ledger.get(approval.approvalId);
    assert.equal(claimed?.actionStatus, 'failed');
    assert.equal(typeof claimed?.claimedAt, 'number');
    f.setOwner(true);
    await assert.rejects(asynchronous.execute(human, plan, approval.approvalId), denied('approval-used'));
    f.assertZeroWrites();
  } finally {
    ledger.close();
  }
});

test('no provider call when a plan adds an unapproved provider argument', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  await assert.rejects(
    f.service.execute(human, { ...plan, recordId: 'SYNTHOTHER001' }, approval.approvalId),
    denied('invalid-plan'),
  );
  f.assertZeroWrites();
});

test('a failed Registry read leaves both mutation methods untouched', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  f.onRead(() => { throw new Error('Synthetic provider fault'); });
  await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied('evidence-unavailable'));
  f.assertZeroWrites();
});

test('edits to the approved precondition or policy revision stop before dispatch', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  await assert.rejects(
    f.service.execute(human, { ...plan, expectedState: 'quarantined' }, approval.approvalId),
    denied('plan-changed'),
  );
  await assert.rejects(
    f.service.execute(human, { ...plan, policyRevision: 'synthetic-alternative' }, approval.approvalId),
    denied('plan-changed'),
  );
  f.assertZeroWrites();
});

test('execution rechecks active detection, auto-detected provenance, and the exact Runtime', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  f.setEligible(false);
  await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied('target-ineligible'));
  f.setEligible(true);
  f.setDetection(false);
  await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied('target-ineligible'));
  f.setDetection(true);
  f.setUpstream(target.supervisorRuntimeArn);
  await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied('target-ineligible'));
  f.setUpstream(target.runtimeArn);
  f.setStatus('FUTURE_UNKNOWN_STATUS');
  await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied('target-ineligible'));
  f.assertZeroWrites();
});

test('execution stops on a transitional precondition or a changed Registry record version', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  f.setStatus('QUARANTINING');
  await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied('precondition-changed'));
  f.setStatus();
  f.setRecordVersion('2');
  await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied('plan-changed'));
  f.assertZeroWrites();
});

test('the writer is configured for one attempt and the target differs from the supervisor', async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.open({ target: { ...target, runtimeArn: target.supervisorRuntimeArn } }), /separate Runtime ARNs/);
  await assert.rejects(f.open({
    registryWriter: { ...f.writer, config: { ...f.writer.config, maxAttempts: async () => 2 } },
  }), /exactly one attempt/);
  assert.equal(statSync(f.ledgerPath).mode & 0o777, 0o600);
  f.assertZeroWrites();
});

test('acceptance is pending until Registry and probe agree, and reinstatement requires a separate approval', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  const submitted = await f.service.execute(human, plan, approval.approvalId);
  assert.equal(submitted.status, 'submitted');
  assert.equal(submitted.workloadState, 'quarantining');
  assert.deepEqual(f.calls.quarantine, [{ registryId: registryArn, recordId: target.recordId, reason: request.reason }]);
  assert.deepEqual(f.calls.probe, []);
  f.setStatus('QUARANTINING');
  assert.equal((await f.service.readBack(human, approval.approvalId)).status, 'submitted');
  assert.deepEqual(f.calls.probe, []);
  f.setStatus('QUARANTINED');
  assert.equal((await f.service.readBack(human, approval.approvalId)).status, 'submitted');
  f.setProbe('quarantine_enforced');
  const verified = await f.service.readBack(human, approval.approvalId);
  assert.equal(verified.status, 'verified');
  assert.equal(verified.workloadState, 'quarantined');
  assert.ok(verified.evidenceIds.length >= 3);
  assert.ok(verified.evidenceIds.every((id) => !id.includes('synthetic-private')));
  assert.ok(f.calls.probe.every((arn) => arn === target.runtimeArn));

  const reinstate = await f.service.createPlan(human, { ...request, operation: 'reinstate', reason: 'Exercise complete' });
  await assert.rejects(f.service.execute(human, reinstate, approval.approvalId), denied('approval-mismatch'));
  assert.deepEqual(f.calls.reinstate, []);
  const distinctApproval = await f.service.approve(human, reinstate);
  const restoring = await f.service.execute(human, reinstate, distinctApproval.approvalId);
  assert.equal(restoring.status, 'submitted');
  assert.equal(restoring.workloadState, 'reinstating');
  assert.deepEqual(f.calls.reinstate, [{ registryId: registryArn, recordId: target.recordId }]);

  f.setStatus('UNQUARANTINING');
  assert.equal((await f.service.readBack(human, distinctApproval.approvalId)).status, 'submitted');
  f.setStatus();
  assert.equal((await f.service.readBack(human, distinctApproval.approvalId)).status, 'submitted');
  f.setProbe('invocation_succeeded');
  const restored = await f.service.readBack(human, distinctApproval.approvalId);
  assert.equal(restored.status, 'verified');
  assert.equal(restored.workloadState, 'invocable');
  assert.equal(f.calls.quarantine.length, 1);
  assert.equal(f.calls.reinstate.length, 1);
});

test('a concurrent replay through another ledger connection and a replay after reopening cannot write', async (t) => {
  const f = await fixture(t);
  const second = await f.open();
  const { plan, approval } = await f.prepare();
  const outcomes = await Promise.allSettled([
    f.service.execute(human, plan, approval.approvalId),
    second.execute(human, plan, approval.approvalId),
  ]);
  assert.equal(outcomes.filter(({ status }) => status === 'fulfilled').length, 1);
  assert.equal(outcomes.filter(({ status }) => status === 'rejected').length, 1);
  assert.equal(f.calls.quarantine.length, 1);
  f.close(f.service);
  f.close(second);
  const restarted = await f.open();
  await assert.rejects(restarted.execute(human, plan, approval.approvalId), denied('approval-used'));
  assert.equal(f.calls.quarantine.length, 1);
  assert.equal(f.calls.reinstate.length, 0);
});

test('distinct approvals for one target cannot race into two writes', async (t) => {
  const f = await fixture(t);
  const second = await f.open();
  const firstApproval = await f.prepare();
  const secondApproval = await second.approve(human, firstApproval.plan);
  const attempts = await Promise.allSettled([
    f.service.execute(human, firstApproval.plan, firstApproval.approval.approvalId),
    second.execute(human, firstApproval.plan, secondApproval.approvalId),
  ]);
  assert.notEqual(firstApproval.approval.approvalId, secondApproval.approvalId);
  assert.equal(attempts.filter(({ status }) => status === 'fulfilled').length, 1);
  assert.equal(f.calls.quarantine.length, 1);
  assert.equal(f.calls.reinstate.length, 0);
});

test('a timeout after transport handoff stays pending past expiry and blocks another write', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  f.setOutcome('timeout');
  f.onTransportHandoff(async () => {
    await Promise.resolve();
    f.setTime(Date.parse(approval.expiresAt));
  });
  const submitted = await f.service.execute(human, plan, approval.approvalId);
  assert.equal(submitted.status, 'submitted');
  assert.equal(submitted.workloadState, 'unknown');

  const reads = f.calls.reads;
  const pending = await f.service.readBack(human, approval.approvalId);
  assert.equal(pending.status, 'submitted');
  assert.equal(pending.workloadState, 'unknown');
  assert.equal(f.calls.reads, reads + 1);
  assert.deepEqual(f.calls.probe, []);
  await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied('approval-used'));

  const another = await f.prepare();
  await assert.rejects(f.service.execute(human, another.plan, another.approval.approvalId), denied('target-busy'));
  assert.equal(f.calls.quarantine.length, 1);
  f.setStatus('QUARANTINED');
  f.setProbe('quarantine_enforced');
  const stateOnly = await f.service.readBack(human, approval.approvalId);
  assert.equal(stateOnly.status, 'submitted');
  assert.equal(stateOnly.workloadState, 'quarantined');
  assert.ok(stateOnly.evidenceIds.length >= 3);
  const reinstatement = await f.service.createPlan(human, { ...request, operation: 'reinstate' });
  const distinctApproval = await f.service.approve(human, reinstatement);
  await assert.rejects(f.service.execute(human, reinstatement, distinctApproval.approvalId), denied('target-busy'));
  assert.equal(f.calls.quarantine.length, 1);
  assert.equal(f.calls.reinstate.length, 0);
});

test('an accepted result without a linked provider receipt leaves a matching state unattributed', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  f.setOutcome('acceptedWithoutReceipt');
  assert.equal((await f.service.execute(human, plan, approval.approvalId)).status, 'submitted');
  f.setStatus('QUARANTINED');
  f.setProbe('quarantine_enforced');
  const receipt = await f.service.readBack(human, approval.approvalId);
  assert.equal(receipt.status, 'submitted');
  assert.equal(receipt.workloadState, 'quarantined');
  assert.equal(f.calls.quarantine.length, 1);
});

test('reopening an older unlinked action restores the pending hold', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  f.setOutcome('timeout');
  await f.service.execute(human, plan, approval.approvalId);
  f.setStatus('QUARANTINED');
  f.setProbe('quarantine_enforced');
  await f.service.readBack(human, approval.approvalId);
  f.close(f.service);
  const previousLedger = new DatabaseSync(f.ledgerPath);
  try {
    previousLedger.prepare("UPDATE approvals SET actionStatus = 'verified' WHERE approvalId = ?").run(approval.approvalId);
  } finally {
    previousLedger.close();
  }

  const reopened = await f.open();
  const stateOnly = await reopened.readBack(human, approval.approvalId);
  assert.equal(stateOnly.status, 'submitted');
  assert.equal(stateOnly.workloadState, 'quarantined');
  const planToReinstate = await reopened.createPlan(human, { ...request, operation: 'reinstate' });
  const next = await reopened.approve(human, planToReinstate);
  await assert.rejects(reopened.execute(human, planToReinstate, next.approvalId), denied('target-busy'));
  assert.equal(f.calls.quarantine.length, 1);
  assert.equal(f.calls.reinstate.length, 0);
});

test('a documented provider rejection consumes the approval without reporting a change', async (t) => {
  const f = await fixture(t);
  const { plan, approval } = await f.prepare();
  f.setOutcome('rejected');
  const result = await f.service.execute(human, plan, approval.approvalId);
  assert.equal(result.status, 'failed');
  assert.equal(result.workloadState, 'unknown');
  await assert.rejects(f.service.execute(human, plan, approval.approvalId), denied('approval-used'));
  assert.equal(f.calls.quarantine.length, 1);
  assert.deepEqual(f.calls.probe, []);
});
