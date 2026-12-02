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

export type ManagedContextState = {
  activation?: ManagedContextActivation;
  receipt?: ManagedContextReceipt;
  binding?: ManagedContextBinding;
};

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
  // Read one detached, coherent snapshot of the current grant, receipt and effective deployment binding.
  readAdmittedState(request: ManagedInvestigationRequest): Promise<ManagedContextState>;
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

type Admission = Readonly<{ grant: Readonly<ManagedContextActivation>; binding: ManagedContextBinding }>;

function admittedReceipt(state: ManagedContextState, admission: Admission, scope: SessionScope) {
  const { activation, receipt, binding } = state;
  const { grant, binding: expected } = admission;
  const { lease } = expected;
  if (activation && matchesRequest(activation, scope) && matchesRequest(grant, scope) &&
      activation.startsAtMs === grant.startsAtMs && activation.expiresAtMs === grant.expiresAtMs &&
      activation.operatorRef === lease.operatorRef && activation.gatewayId === lease.gatewayId &&
      activation.targetId === lease.targetId && activation.targetName === lease.targetName &&
      scope.sessionId === lease.privateSessionRef && matchesReceipt(receipt, scope, lease.privateSessionRef) &&
      sameBinding(binding, expected) && isActiveTrialWindow(lease.startsAtMs, lease.expiresAtMs, Date.now())) {
    return receipt;
  }
}

export function createManagedContextHooks(backend: ManagedContextBackend) {
  let admitted: Admission | undefined;

  async function authorize(request: ManagedInvestigationRequest): Promise<ManagedContextActivation | undefined> {
    const admission = admitted;
    if (admission) {
      if (!matchesRequest(admission.grant, request)) return;
      const scope = { ...request, sessionId: admission.binding.lease.privateSessionRef };
      const current = admittedReceipt(await backend.readAdmittedState(request), admission, scope);
      if (admitted === admission && current && current.turnId === undefined && current.eventId === undefined) {
        return admission.grant;
      }
      return;
    }
    const grant = await backend.readActivation();
    if (!admitted && grant && matchesRequest(grant, request) &&
        isActiveTrialWindow(grant.startsAtMs, grant.expiresAtMs, Date.now())) {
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
    const admission = Object.freeze({ grant, binding });
    const close = async () => {
      if (admitted === admission) admitted = undefined;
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
      const current = admittedReceipt(await backend.readAdmittedState(scope), admission, scope);
      if (admitted || !current || current.turnId !== undefined || current.eventId !== undefined) {
        throw new Error('Context lease installation was not verified.');
      }
    } catch (error) {
      await close();
      throw error;
    }
    admitted = admission;
    return { ...binding.lease, close };
  }

  async function verifyEvidence(scope: SessionScope, evidence: EvidenceRef): Promise<boolean> {
    const admission = admitted;
    const candidate = { ...evidence };
    if (!admission || !matchesRequest(admission.grant, scope) ||
        scope.sessionId !== admission.binding.lease.privateSessionRef || !isTrialReference(candidate.evidenceId)) return false;
    const initial = admittedReceipt(await backend.readAdmittedState(scope), admission, scope);
    if (admitted !== admission || !initial || !isTrialReference(initial.turnId)) return false;
    const { turnId, eventId } = initial;
    const { binding } = admission;
    const { lease } = binding;
    const rows = await backend.readEvidence(binding, candidate.evidenceId);
    const [row] = rows;
    const observedAtMs = Date.parse(candidate.observedAt);
    if (admitted !== admission || rows.length !== 1 || !row || row.investigationId !== lease.investigationId ||
        row.targetRef !== lease.targetRef || row.operatorRef !== lease.operatorRef ||
        row.privateSessionRef !== lease.privateSessionRef ||
        !(lease.startsAtMs <= observedAtMs && observedAtMs < lease.expiresAtMs) ||
        row.evidenceId !== candidate.evidenceId || row.source !== candidate.source ||
        row.observedAt !== candidate.observedAt || row.sourceRevision !== candidate.sourceRevision ||
        row.summary !== candidate.summary) return false;

    const latest = admittedReceipt(await backend.readAdmittedState(scope), admission, scope);
    return admitted === admission && latest?.turnId === turnId && latest.eventId === eventId;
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
