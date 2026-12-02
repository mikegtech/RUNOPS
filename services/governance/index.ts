import { createHash, randomUUID } from 'node:crypto';
import type { ActionReceipt, ApprovalReceipt, ControlPlan } from '../../packages/contracts/src/index.ts';
import { ApprovalLedger, GovernanceDenied, type ApprovalStore } from './ledger.ts';
import { bindRegistry, type DedicatedTarget, type RegistryReader, type RegistryWriter } from './registry.ts';

export { GovernanceDenied, type ApprovalStore, type DenialCode } from './ledger.ts';

const policyRevision = 'runops-governance-v2';
const approvalLifetimeMs = 5 * 60 * 1000;
const opaqueRef = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const approvalRef = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

const actions = {
  quarantine: { before: 'invocable', pending: 'quarantining', after: 'quarantined', effect: 'quarantine_enforced' },
  reinstate: { before: 'quarantined', pending: 'reinstating', after: 'invocable', effect: 'invocation_succeeded' },
} as const;

/** Construct this from the native operator session on the server. */
export interface NativeOperator {
  readonly kind: 'human-operator';
  readonly subject: string;
}

export interface ProbePurpose {
  key: string;
  expected: 'quarantine_enforced' | 'invocation_succeeded';
}

export interface ProbeResult {
  outcome: 'quarantine_enforced' | 'invocation_succeeded' | 'inconclusive';
  providerRequestId?: string;
}

type GovernanceOptions = {
  target: DedicatedTarget;
  registryReader: RegistryReader;
  registryWriter: RegistryWriter;
  /** Resolve the permitted human and investigation binding from native server records. */
  ownsInvestigation(subject: string, investigationId: string, targetRef: string): Promise<boolean>;
  /** Calls the fixed test Runtime using a separate, invocation-only identity. */
  probe(runtimeArn: string, signal: AbortSignal, purpose: ProbePurpose): Promise<ProbeResult>;
  now?: () => number;
} & (
  | { ledgerPath: string; store?: never }
  | { store: ApprovalStore; ledgerPath?: never }
);

type PlanRequest = Pick<ControlPlan, 'investigationId' | 'targetRef' | 'operation' | 'reason'>;

function digest(fields: readonly unknown[]) {
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

function parseRequest(request: unknown, withPlan: true): ControlPlan;
function parseRequest(request: unknown, withPlan: false): PlanRequest;
function parseRequest(request: unknown, withPlan: boolean): PlanRequest | ControlPlan {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw new GovernanceDenied('invalid-plan');
  }
  const keys = ['investigationId', 'targetRef', 'operation', 'reason'];
  if (withPlan) keys.push('expectedState', 'policyRevision', 'planDigest');
  if (Object.keys(request).length !== keys.length || keys.some((key) => !Object.hasOwn(request, key))) {
    throw new GovernanceDenied('invalid-plan');
  }
  const { investigationId, targetRef, operation, reason, expectedState, policyRevision, planDigest } =
    request as Record<string, unknown>;
  if (
    typeof investigationId !== 'string' || !opaqueRef.test(investigationId) ||
    typeof targetRef !== 'string' || !opaqueRef.test(targetRef) ||
    (operation !== 'quarantine' && operation !== 'reinstate') ||
    typeof reason !== 'string' || reason.trim().length === 0 || Array.from(reason).length > 255 ||
    /[\x00-\x1F\x7F]/.test(reason)
  ) {
    throw new GovernanceDenied('invalid-plan');
  }
  const fields: PlanRequest = { investigationId, targetRef, operation, reason };
  if (!withPlan) return fields;

  if (
    (expectedState !== 'invocable' && expectedState !== 'quarantined') ||
    typeof policyRevision !== 'string' || typeof planDigest !== 'string' || !/^[a-f0-9]{64}$/.test(planDigest)
  ) {
    throw new GovernanceDenied('invalid-plan');
  }
  return { ...fields, expectedState, policyRevision, planDigest };
}

function operatorSubject(operator: NativeOperator) {
  if (operator?.kind !== 'human-operator' || typeof operator.subject !== 'string' || !operator.subject.trim()) {
    throw new GovernanceDenied('operator-required');
  }
  return operator.subject;
}

export async function createGovernance(options: GovernanceOptions) {
  const target = { ...options.target };
  if (!opaqueRef.test(target.targetRef)) throw new Error('Configure an opaque target reference.');
  if (!options.store && (!options.ledgerPath || options.ledgerPath === ':memory:')) {
    throw new Error('Configure a persistent approval ledger.');
  }
  const { ownsInvestigation, probe, now = Date.now } = options;
  const registry = await bindRegistry(target, options.registryReader, options.registryWriter);
  const localLedger = options.ledgerPath === undefined ? undefined : new ApprovalLedger(options.ledgerPath);
  const configuredLedger = options.store ?? localLedger;
  if (!configuredLedger) throw new Error('Configure a persistent approval ledger.');
  const ledger = configuredLedger;
  const runtimeKey = digest([target.runtimeArn]);
  const scopeDigest = digest([
    target.targetRef, target.accountId, target.region, target.registryArn, target.recordId,
    target.runtimeArn, target.supervisorRuntimeArn,
  ]);

  async function authorize(subject: string, request: Pick<PlanRequest, 'targetRef' | 'investigationId'>) {
    if (request.targetRef !== target.targetRef) throw new GovernanceDenied('not-allowlisted');
    let owns = false;
    try {
      owns = (await ownsInvestigation(subject, request.investigationId, request.targetRef)) === true;
    } catch {
      throw new GovernanceDenied('ownership-denied');
    }
    if (!owns) throw new GovernanceDenied('ownership-denied');
  }

  async function observe() {
    try {
      return await registry.observe();
    } catch {
      throw new GovernanceDenied('evidence-unavailable');
    }
  }

  async function canonicalPlan(subject: string, request: PlanRequest) {
    const generation = await ledger.generation(runtimeKey);
    const observed = await observe();
    if (!observed.eligible) throw new GovernanceDenied('target-ineligible');
    const { investigationId, targetRef, operation, reason } = request;
    const expectedState = actions[operation].before;
    if (observed.state !== expectedState) throw new GovernanceDenied('precondition-changed');
    const plan: ControlPlan = {
      investigationId, targetRef, operation, expectedState, reason, policyRevision,
      planDigest: digest([
        policyRevision, subject, investigationId, scopeDigest, operation, reason, expectedState,
        observed.recordVersion, generation,
      ]),
    };
    return { plan, generation };
  }

  async function checkPlan(subject: string, requested: ControlPlan) {
    const canonical = await canonicalPlan(subject, requested);
    if (
      requested.planDigest !== canonical.plan.planDigest ||
      requested.expectedState !== canonical.plan.expectedState ||
      requested.policyRevision !== canonical.plan.policyRevision
    ) throw new GovernanceDenied('plan-changed');
    return canonical;
  }

  async function loadApproval(approvalId: unknown, subject: string) {
    if (typeof approvalId !== 'string' || !approvalRef.test(approvalId)) {
      throw new GovernanceDenied('approval-required');
    }
    const approval = await ledger.get(approvalId);
    if (!approval || approval.subject !== subject || approval.scopeDigest !== scopeDigest) {
      throw new GovernanceDenied('approval-required');
    }
    return approval;
  }

  return {
    close: () => localLedger?.close(),

    async createPlan(operator: NativeOperator, input: unknown): Promise<ControlPlan> {
      const subject = operatorSubject(operator);
      const request = parseRequest(input, false);
      await authorize(subject, request);
      return (await canonicalPlan(subject, request)).plan;
    },

    async approve(operator: NativeOperator, input: unknown): Promise<ApprovalReceipt> {
      const subject = operatorSubject(operator);
      const request = parseRequest(input, true);
      await authorize(subject, request);
      const { plan } = await checkPlan(subject, request);
      await authorize(subject, plan);
      const approvalId = randomUUID();
      const expiresAt = now() + approvalLifetimeMs;
      await ledger.issue({
        approvalId, subject, expiresAt, runtimeKey, scopeDigest, digest: plan.planDigest,
        investigationId: plan.investigationId, operation: plan.operation, targetRef: plan.targetRef,
      });
      return { approvalId, planDigest: plan.planDigest, expiresAt: new Date(expiresAt).toISOString() };
    },

    async execute(operator: NativeOperator, input: unknown, approvalId: unknown): Promise<ActionReceipt> {
      const subject = operatorSubject(operator);
      const request = parseRequest(input, true);
      await authorize(subject, request);
      const approval = await loadApproval(approvalId, subject);
      if (
        approval.digest !== request.planDigest || approval.investigationId !== request.investigationId ||
        approval.operation !== request.operation || approval.targetRef !== request.targetRef
      ) throw new GovernanceDenied('approval-mismatch');
      if (approval.claimedAt !== null) throw new GovernanceDenied('approval-used');
      if (now() >= approval.expiresAt) throw new GovernanceDenied('approval-expired');

      const { plan, generation } = await checkPlan(subject, request);
      await authorize(subject, plan);
      const id = approval.approvalId;
      const expiresAt = await ledger.claim(id, generation, now);
      // A managed-store claim can complete after the native session or ownership was revoked.
      try {
        await authorize(subject, plan);
        if (now() >= expiresAt) throw new GovernanceDenied('approval-expired');
      } catch (error) {
        await ledger.record(id, 'dispatching', 'failed', 'unknown', now(), []);
        throw error;
      }

      const result = await registry.dispatch(plan.operation, plan.reason, { expiresAt, now });
      const state = result.outcome === 'accepted' ? actions[plan.operation].pending : 'unknown';
      const status = result.outcome === 'accepted' || result.outcome === 'uncertain' ? 'submitted' : 'failed';
      await ledger.record(id, 'dispatching', status, state, now(), [
        { source: 'registry-dispatch', result: result.outcome, providerRequestId: result.providerRequestId },
      ]);
      if (result.outcome === 'expired') throw new GovernanceDenied('approval-expired');
      return ledger.receipt(id);
    },

    async readBack(operator: NativeOperator, approvalId: unknown): Promise<ActionReceipt> {
      const subject = operatorSubject(operator);
      const approval = await loadApproval(approvalId, subject);
      await authorize(subject, approval);
      const id = approval.approvalId;
      if (approval.actionStatus !== 'submitted') return ledger.receipt(id);

      const action = actions[approval.operation];
      const observed = await observe().catch(() => undefined);
      let probeResult: ProbeResult = { outcome: 'inconclusive' };
      if (observed?.eligible && observed.state === action.after) {
        await authorize(subject, approval);
        try {
          probeResult = await probe(target.runtimeArn, AbortSignal.timeout(10_000), { key: id, expected: action.effect });
        } catch {
          probeResult = { outcome: 'inconclusive' };
        }
      }
      if (observed?.eligible && observed.state === action.after && probeResult.outcome === action.effect) {
        // A matching state alone cannot attribute a timed-out or unlinked request.
        if (approval.dispatchAttributed || approval.workloadState !== action.after) {
          const status = approval.dispatchAttributed ? 'verified' : 'submitted';
          await ledger.record(id, 'submitted', status, action.after, now(), [
            { source: 'registry-read-back', result: observed.state, providerRequestId: observed.providerRequestId },
            { source: 'runtime-probe', result: probeResult.outcome, providerRequestId: probeResult.providerRequestId },
          ]);
        }
      } else {
        const state = observed?.eligible && observed.state === action.pending ? action.pending : 'unknown';
        if (state !== approval.workloadState) {
          await ledger.record(id, 'submitted', 'submitted', state, now(), [
            {
              source: 'registry-read-back',
              result: observed?.eligible ? observed.state : 'unavailable',
              providerRequestId: observed?.eligible ? observed.providerRequestId : undefined,
            },
          ]);
        }
      }
      return ledger.receipt(id);
    },
  };
}
