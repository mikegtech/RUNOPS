import { deepStrictEqual, equal, rejects } from 'node:assert/strict';
import { test } from 'node:test';
import type { EvidenceRef, ManagedInvestigationRequest } from '../../packages/contracts/src/index.js';
import { createManagedContextHooks } from './managed.js';
import type {
  ManagedContextActivation, ManagedContextBackend, ManagedContextBinding, ManagedContextEvidence, ManagedContextReceipt,
} from './managed.js';

const now = Date.parse('2026-12-02T12:00:00.000Z');
const request: ManagedInvestigationRequest = {
  ownerSubject: 'fixture-owner', caseKey: 'fixture-case',
  input: { investigationId: 'fixture-investigation', targetRef: 'fixture-target', question: 'Read scoped evidence.' },
};
const { investigationId, targetRef } = request.input;
const receipt: ManagedContextReceipt = { investigationId, targetRef, sessionId: 'fixture-session' };
const scope = { ...request, sessionId: receipt.sessionId, acceptedExpiresAtMs: now + 30_000 };
const turn = { ...receipt, turnId: 'fixture-turn', eventId: 'fixture-event' };
const candidate: EvidenceRef = {
  evidenceId: 'fixture-evidence', source: 'knowledge', observedAt: new Date(now + 1).toISOString(),
  summary: 'Read an approved runbook revision.', sourceRevision: 'verification-gap-r1',
};

function fixture() {
  let binding: ManagedContextBinding | undefined;
  let privateReceipt: ManagedContextReceipt | undefined;
  const usedSessions = new Set<string>();
  const state = {
    grant: {
      ...request.input, ownerSubject: request.ownerSubject, caseKey: request.caseKey, operatorRef: 'fixture-operator',
      gatewayId: 'fixture-gateway', targetId: 'fixture-lambda', targetName: 'fixture-context',
      startsAtMs: now - 10_000, expiresAtMs: now + 60_000,
    } as ManagedContextActivation | undefined,
    evidence: [] as ManagedContextEvidence[],
    ledgerReads: 0, closeAttempts: 0,
  };
  const backend: ManagedContextBackend = {
    async readActivation() { return state.grant; },
    async readReceipt(staged) {
      deepStrictEqual(staged.input, request.input);
      equal(staged.ownerSubject, request.ownerSubject);
      equal(staged.caseKey, request.caseKey);
      return privateReceipt;
    },
    async writeReceipt(_request, previous, next) {
      if (previous !== privateReceipt) return false;
      privateReceipt = next;
      return true;
    },
    async installLease(next) {
      if (binding || usedSessions.has(next.lease.privateSessionRef)) return false;
      usedSessions.add(next.lease.privateSessionRef);
      binding = next;
      return true;
    },
    async readLease() { return binding; },
    async readAdmittedState(staged) {
      deepStrictEqual(staged.input, request.input);
      equal(staged.ownerSubject, request.ownerSubject);
      equal(staged.caseKey, request.caseKey);
      return structuredClone({ activation: state.grant, receipt: privateReceipt, binding });
    },
    async closeLease(expected) {
      state.closeAttempts += 1;
      if (binding === expected) binding = undefined;
    },
    async readEvidence() {
      state.ledgerReads += 1;
      return state.evidence;
    },
  };
  return { backend, state, hooks: createManagedContextHooks(backend),
    changeEffectiveBinding(next: ManagedContextBinding | undefined) { binding = next; },
    changeReceipt(next: ManagedContextReceipt) { privateReceipt = next; },
  };
}

function rowFor(operatorRef: string): ManagedContextEvidence {
  return { ...candidate, investigationId, targetRef, operatorRef, privateSessionRef: scope.sessionId };
}

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test('authorizes one exact staged request only during its approved window', async t => {
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const { hooks, state } = fixture();
  deepStrictEqual(await hooks.authorize(request), state.grant);
  for (const altered of [
    { ...request, ownerSubject: 'alternate-owner' },
    { ...request, caseKey: 'alternate-case' },
    ...Object.keys(request.input).map(field => ({ ...request, input: { ...request.input, [field]: 'alternate' } })),
  ]) {
    equal(await hooks.authorize(altered), undefined);
    await rejects(hooks.bind({ ...altered, sessionId: scope.sessionId, acceptedExpiresAtMs: scope.acceptedExpiresAtMs }),
      /outside the staged activation/);
  }
  clock = now + 60_000;
  equal(await hooks.authorize(request), undefined);
});

test('binds a fresh recorded session and gives only an exact short, exclusive lease', async t => {
  t.mock.method(Date, 'now', () => now);
  const { hooks, backend, state } = fixture();
  await rejects(hooks.bind(scope), /outside the staged activation/);
  await hooks.recordPrivateReceipt(request, receipt);
  await rejects(hooks.bind({ ...scope, sessionId: 'alternate-session' }), /outside the staged activation/);
  await rejects(hooks.bind({ ...scope, acceptedExpiresAtMs: now + 60_001 }), /outside the staged activation/);
  const lease = await hooks.bind(scope);
  const { close, ...installed } = lease;
  deepStrictEqual((await backend.readLease())?.lease, installed);
  equal(installed.startsAtMs, now);
  equal(installed.expiresAtMs, scope.acceptedExpiresAtMs);
  await rejects(hooks.bind(scope), /slot is unavailable/);
  equal(state.closeAttempts, 0);
  await close();
  equal(await backend.readLease(), undefined);
  await rejects(hooks.bind(scope), /slot is unavailable/);
});

test('rolls back an ambiguous install and mismatched read-back and detects an unverified close', async t => {
  t.mock.method(Date, 'now', () => now);
  for (const problem of ['ambiguous install', 'mismatched read-back', 'unverified close']) {
    const { hooks, backend, state } = fixture();
    const install = backend.installLease;
    const read = backend.readLease;
    if (problem === 'ambiguous install') {
      backend.installLease = async binding => {
        await install(binding);
        throw new Error('Synthetic lost acknowledgement');
      };
    } else if (problem === 'mismatched read-back') {
      const snapshot = backend.readAdmittedState;
      backend.readAdmittedState = async staged => {
        const state = await snapshot(staged);
        const actual = state.binding;
        return { ...state, binding: actual && { ...actual, lease: { ...actual.lease, gatewayId: 'alternate-gateway' } } };
      };
    } else {
      backend.closeLease = async () => { state.closeAttempts += 1; };
    }
    await hooks.recordPrivateReceipt(request, receipt);
    if (problem === 'unverified close') {
      const lease = await hooks.bind(scope);
      await rejects(lease.close(), /closure was not verified/);
    } else {
      await rejects(hooks.bind(scope), /installation was not verified/);
      equal(await read(), undefined);
    }
    equal(state.closeAttempts, 1);
  }
});

test('retains only the exact private session and turn receipt while rejecting replacement', async t => {
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const { hooks, backend } = fixture();
  await rejects(hooks.recordPrivateReceipt(request, turn), /cannot replace/);
  await hooks.recordPrivateReceipt(request, { ...receipt, extra: 'synthetic-value' } as ManagedContextReceipt);
  deepStrictEqual(await backend.readReceipt(request), receipt);
  await rejects(hooks.recordPrivateReceipt(request, { ...turn, sessionId: 'alternate-session' }), /recorded session/);
  await rejects(hooks.recordPrivateReceipt(request, { ...receipt, eventId: 'fixture-event' }), /staged activation/);
  clock = now + 60_000;
  await hooks.recordPrivateReceipt(request, turn);
  await hooks.recordPrivateReceipt(request, turn);
  await hooks.recordPrivateReceipt(request, { ...receipt, turnId: turn.turnId });
  await rejects(hooks.recordPrivateReceipt(request, { ...turn, eventId: 'alternate-event' }), /cannot replace/);
  await rejects(hooks.recordPrivateReceipt(request, { ...turn, turnId: 'alternate-turn' }), /cannot replace/);
  deepStrictEqual(await backend.readReceipt(request), turn);
});

test('retires an installation that becomes verifiable only after the admission deadline', async t => {
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const { hooks, backend, state } = fixture();
  const read = backend.readAdmittedState;
  backend.readAdmittedState = async staged => {
    clock = scope.acceptedExpiresAtMs;
    return read(staged);
  };
  await hooks.recordPrivateReceipt(request, receipt);
  await rejects(hooks.bind(scope), /installation was not verified/);
  equal(await backend.readLease(), undefined);
  equal(state.closeAttempts, 1);
});

test('verifies only one exact independent ledger row in the active operator and session lease', async t => {
  let clock = now + 1;
  t.mock.method(Date, 'now', () => clock);
  const { hooks, backend, state } = fixture();
  await hooks.recordPrivateReceipt(request, receipt);
  const lease = await hooks.bind(scope);
  equal(await hooks.verifyEvidence(scope, candidate), false);
  equal(state.ledgerReads, 0);
  await hooks.recordPrivateReceipt(request, turn);
  const row = rowFor(lease.operatorRef);
  state.evidence = [row];
  equal(await hooks.verifyEvidence(scope, candidate), true);
  equal(await hooks.verifyEvidence({ ...scope, sessionId: 'alternate-session' }, candidate), false);
  for (const field of ['investigationId', 'targetRef', 'operatorRef', 'privateSessionRef', 'evidenceId',
    'source', 'observedAt', 'sourceRevision', 'summary']) {
    state.evidence = [{ ...row, [field]: 'alternate' }];
    equal(await hooks.verifyEvidence(scope, candidate), false, field);
  }
  const old = { ...candidate, observedAt: new Date(now).toISOString() };
  state.evidence = [{ ...row, observedAt: old.observedAt }];
  equal(await hooks.verifyEvidence(scope, old), false);
  state.evidence = [row, row];
  equal(await hooks.verifyEvidence(scope, candidate), false);
  state.evidence = [row];
  const read = backend.readEvidence;
  backend.readEvidence = async (binding, evidenceId) => {
    clock = scope.acceptedExpiresAtMs;
    return read(binding, evidenceId);
  };
  equal(await hooks.verifyEvidence(scope, candidate), false);
  await lease.close();
});

test('denies a lease torn down while the handoff read-back is pending', async t => {
  t.mock.method(Date, 'now', () => now);
  const { hooks, backend, changeEffectiveBinding } = fixture();
  const waiting = signal();
  const resume = signal();
  const read = backend.readAdmittedState;
  backend.readAdmittedState = async staged => {
    waiting.resolve();
    await resume.promise;
    return read(staged);
  };
  await hooks.recordPrivateReceipt(request, receipt);
  const opening = hooks.bind(scope);
  await waiting.promise;
  changeEffectiveBinding(undefined);
  resume.resolve();
  await rejects(opening, /installation was not verified/);
  equal(await backend.readLease(), undefined);
});

test('denies the broker post-bind dispatch check after effective teardown', async t => {
  t.mock.method(Date, 'now', () => now);
  const { hooks, changeEffectiveBinding } = fixture();
  await hooks.recordPrivateReceipt(request, receipt);
  await hooks.bind(scope);
  equal((await hooks.authorize(request))?.investigationId, investigationId);
  changeEffectiveBinding(undefined);
  equal(await hooks.authorize(request), undefined);
});

test('denies evidence when the effective binding changes the admitted deadline', async t => {
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const { hooks, backend, state, changeEffectiveBinding } = fixture();
  await hooks.recordPrivateReceipt(request, receipt);
  const lease = await hooks.bind(scope);
  const binding = await backend.readLease();
  if (!binding) throw new Error('Missing synthetic binding');
  await hooks.recordPrivateReceipt(request, turn);
  state.evidence = [rowFor(lease.operatorRef)];
  changeEffectiveBinding({ ...binding, lease: { ...binding.lease, expiresAtMs: lease.expiresAtMs + 1 } });
  equal(await hooks.verifyEvidence(scope, candidate), false);
  clock = lease.expiresAtMs;
  equal(await hooks.verifyEvidence(scope, candidate), false);
  equal(state.ledgerReads, 0);
});

test('revalidates closure, owner activation and the same turn after independent evidence I/O', async t => {
  t.mock.method(Date, 'now', () => now);
  for (const change of ['effective teardown', 'local close', 'grant revocation', 'changed turn']) {
    const { hooks, backend, state, changeEffectiveBinding, changeReceipt } = fixture();
    await hooks.recordPrivateReceipt(request, receipt);
    const lease = await hooks.bind(scope);
    await hooks.recordPrivateReceipt(request, turn);
    state.evidence = [rowFor(lease.operatorRef)];
    const waiting = signal();
    const resume = signal();
    const read = backend.readEvidence;
    backend.readEvidence = async (binding, evidenceId) => {
      const rows = await read(binding, evidenceId);
      waiting.resolve();
      await resume.promise;
      return rows;
    };
    const verification = hooks.verifyEvidence(scope, candidate);
    await waiting.promise;
    const finishClose = signal();
    let closing: Promise<void> | undefined;
    if (change === 'effective teardown') changeEffectiveBinding(undefined);
    if (change === 'local close') {
      const close = backend.closeLease;
      backend.closeLease = async binding => {
        await finishClose.promise;
        await close(binding);
      };
      closing = lease.close();
    }
    if (change === 'grant revocation') state.grant = undefined;
    if (change === 'changed turn') changeReceipt({ ...turn, turnId: 'alternate-turn' });
    resume.resolve();
    equal(await verification, false, change);
    finishClose.resolve();
    await closing;
    equal(state.ledgerReads, 1);
  }
});
