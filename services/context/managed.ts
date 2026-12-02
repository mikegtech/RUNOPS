import type { EvidenceRef, ManagedInvestigationRequest } from '../../packages/contracts/src/index.js';
import { isActiveTrialWindow, isTrialReference } from './lab.js';
import type { PrivateTrialLease } from './lab.js';

export type ManagedContextActivation = Pick<PrivateTrialLease,
  'operatorRef' | 'investigationId' | 'targetRef' | 'gatewayId' | 'targetId' | 'targetName' | 'startsAtMs' | 'expiresAtMs'
> & Pick<ManagedInvestigationRequest, 'ownerSubject' | 'caseKey'> & { question: string };

type SessionScope = ManagedInvestigationRequest & { sessionId: string };

export type ManagedContextReceipt = {
  investigationId: string;
  targetRef: string;
  sessionId: string;
  turnId?: string;
  eventId?: string;
};

export type ManagedContextBinding = Pick<ManagedInvestigationRequest, 'ownerSubject' | 'caseKey'> & {
  lease: Readonly<PrivateTrialLease>;
};

export type ManagedContextEvidence = EvidenceRef & Pick<PrivateTrialLease,
  'investigationId' | 'targetRef' | 'operatorRef' | 'privateSessionRef'
>;

export interface ManagedContextBackend {
  readActivation(): Promise<ManagedContextActivation | undefined>;
  readReceipt(request: ManagedInvestigationRequest): Promise<ManagedContextReceipt | undefined>;
  // Atomically compare the previous receipt and persist the new projection, keyed by the exact staged request.
  writeReceipt(request: ManagedInvestigationRequest, previous: ManagedContextReceipt | undefined,
    receipt: ManagedContextReceipt): Promise<boolean>;
  // Claim the one slot and one-shot session, then install the exact lease. False means neither changed.
  installLease(binding: ManagedContextBinding): Promise<boolean>;
  // Read the effective deployment binding, correlated with the durable owner and case claim.
  readLease(): Promise<ManagedContextBinding | undefined>;
  // Retire only the exact binding, including partial installation. Resolve after the route is unbound and drained.
  closeLease(binding: ManagedContextBinding): Promise<void>;
  // Independently query the exact trusted Context evidence ledger and return all matching entries.
  readEvidence(binding: ManagedContextBinding, evidenceId: string): Promise<readonly ManagedContextEvidence[]>;
}

function matchesRequest(activation: ManagedContextActivation, request: ManagedInvestigationRequest): boolean {
  return typeof activation.ownerSubject === 'string' && !!activation.ownerSubject &&
    activation.ownerSubject === request.ownerSubject && activation.caseKey === request.caseKey &&
    activation.investigationId === request.input.investigationId && activation.targetRef === request.input.targetRef &&
    typeof activation.question === 'string' && !!activation.question && activation.question === request.input.question &&
    [activation.caseKey, activation.investigationId, activation.targetRef, activation.operatorRef,
      activation.gatewayId, activation.targetId, activation.targetName].every(isTrialReference);
}

function matchesReceipt(receipt: ManagedContextReceipt | undefined, request: ManagedInvestigationRequest,
  sessionId: string): receipt is ManagedContextReceipt {
  return receipt?.sessionId === sessionId && receipt.investigationId === request.input.investigationId &&
    receipt.targetRef === request.input.targetRef;
}

function sameBinding(actual: ManagedContextBinding | undefined, expected: ManagedContextBinding): boolean {
  return Boolean(actual && actual.ownerSubject === expected.ownerSubject && actual.caseKey === expected.caseKey &&
    Object.keys(actual.lease).length === Object.keys(expected.lease).length &&
    Object.entries(expected.lease).every(([key, value]) =>
      Object.hasOwn(actual.lease, key) && actual.lease[key as keyof PrivateTrialLease] === value));
}

function leaseFor(activation: ManagedContextActivation, sessionId: string, startsAtMs: number,
  expiresAtMs: number): ManagedContextBinding {
  const { ownerSubject, caseKey, operatorRef, investigationId, targetRef, gatewayId, targetId, targetName } = activation;
  return Object.freeze({
    ownerSubject, caseKey,
    lease: Object.freeze({
      mode: 'single-investigation-lab', operatorRef, investigationId, targetRef, gatewayId, targetId, targetName,
      privateSessionRef: sessionId, startsAtMs, expiresAtMs,
    }),
  });
}

export function createManagedContextHooks(backend: ManagedContextBackend) {
  async function authorize(request: ManagedInvestigationRequest): Promise<ManagedContextActivation | undefined> {
    const grant = await backend.readActivation();
    if (grant && matchesRequest(grant, request) && isActiveTrialWindow(grant.startsAtMs, grant.expiresAtMs, Date.now())) {
      return Object.freeze({ ...grant });
    }
  }

  async function bind(scope: SessionScope & { acceptedExpiresAtMs: number }) {
    const grant = await authorize(scope);
    if (!grant || !isTrialReference(scope.sessionId) || !Number.isSafeInteger(scope.acceptedExpiresAtMs) ||
        scope.acceptedExpiresAtMs > grant.expiresAtMs) {
      throw new Error('The Context session is outside the staged activation.');
    }
    const receipt = await backend.readReceipt(scope);
    if (!matchesReceipt(receipt, scope, scope.sessionId) || receipt.turnId !== undefined || receipt.eventId !== undefined) {
      throw new Error('The Context session is outside the staged activation.');
    }
    const now = Date.now();
    if (now < grant.startsAtMs || !isActiveTrialWindow(now, scope.acceptedExpiresAtMs, now)) {
      throw new Error('The Context lease window is no longer active.');
    }
    const binding = leaseFor(grant, scope.sessionId, now, scope.acceptedExpiresAtMs);
    const close = async () => {
      await backend.closeLease(binding);
      if (await backend.readLease() !== undefined) throw new Error('Context lease closure was not verified.');
    };
    let installed: boolean;
    try {
      installed = await backend.installLease(binding);
    } catch {
      await close();
      throw new Error('Context lease installation was not verified.');
    }
    if (!installed) throw new Error('The Context lease slot is unavailable.');
    try {
      const actual = await backend.readLease();
      const current = await authorize(scope);
      if (!sameBinding(actual, binding) || !current || current.startsAtMs !== grant.startsAtMs ||
          current.expiresAtMs !== grant.expiresAtMs || !sameBinding(
            leaseFor(current, scope.sessionId, now, scope.acceptedExpiresAtMs), binding) ||
          !isActiveTrialWindow(now, scope.acceptedExpiresAtMs, Date.now())) {
        throw new Error('Context lease installation was not verified.');
      }
    } catch (error) {
      await close();
      throw error;
    }
    return { ...binding.lease, close };
  }

  async function verifyEvidence(scope: SessionScope, evidence: EvidenceRef): Promise<boolean> {
    const grant = await authorize(scope);
    if (!grant || !isTrialReference(scope.sessionId) || !isTrialReference(evidence.evidenceId)) return false;
    const receipt = await backend.readReceipt(scope);
    if (!matchesReceipt(receipt, scope, scope.sessionId) || !receipt.turnId) return false;
    const actual = await backend.readLease();
    if (!actual) return false;
    const { startsAtMs, expiresAtMs } = actual.lease;
    const expected = leaseFor(grant, scope.sessionId, startsAtMs, expiresAtMs);
    if (startsAtMs < grant.startsAtMs || expiresAtMs > grant.expiresAtMs ||
        !sameBinding(actual, expected) || !isActiveTrialWindow(startsAtMs, expiresAtMs, Date.now())) return false;

    const rows = await backend.readEvidence(expected, evidence.evidenceId);
    const [row] = rows;
    const observedAtMs = Date.parse(evidence.observedAt);
    return rows.length === 1 && !!row && row.investigationId === expected.lease.investigationId &&
      row.targetRef === expected.lease.targetRef && row.operatorRef === expected.lease.operatorRef &&
      row.privateSessionRef === expected.lease.privateSessionRef &&
      startsAtMs <= observedAtMs && observedAtMs < expiresAtMs &&
      isActiveTrialWindow(startsAtMs, expiresAtMs, Date.now()) &&
      row.evidenceId === evidence.evidenceId && row.source === evidence.source &&
      row.observedAt === evidence.observedAt && row.sourceRevision === evidence.sourceRevision &&
      row.summary === evidence.summary;
  }

  async function recordPrivateReceipt(request: ManagedInvestigationRequest, receipt: ManagedContextReceipt): Promise<void> {
    const { investigationId, targetRef, sessionId, turnId, eventId } = receipt;
    const grant = await backend.readActivation();
    if (!grant || !matchesRequest(grant, request) || !isTrialReference(sessionId) ||
        !matchesReceipt(receipt, request, sessionId) || (turnId !== undefined && !isTrialReference(turnId)) ||
        (eventId !== undefined && (turnId === undefined || !isTrialReference(eventId)))) {
      throw new Error('The private BMA receipt does not match the staged activation.');
    }
    const previous = await backend.readReceipt(request);
    if (previous && !matchesReceipt(previous, request, sessionId)) {
      throw new Error('The private BMA receipt does not match the recorded session.');
    }
    if (previous && previous.turnId === turnId && (eventId === undefined || previous.eventId === eventId)) return;
    if (turnId === undefined ? Boolean(previous) ||
        !isActiveTrialWindow(grant.startsAtMs, grant.expiresAtMs, Date.now()) : !previous || previous.turnId !== undefined) {
      throw new Error('The private BMA receipt cannot replace the recorded stage.');
    }
    const projected = {
      investigationId, targetRef, sessionId, ...(turnId !== undefined && { turnId }), ...(eventId !== undefined && { eventId }),
    };
    if (!await backend.writeReceipt(request, previous, projected)) {
      throw new Error('The private BMA receipt was not recorded.');
    }
  }

  return { authorize, bind, verifyEvidence, recordPrivateReceipt };
}
