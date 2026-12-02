import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { ActionReceipt, ControlPlan, WorkloadState } from '../../packages/contracts/src/index.ts';

export type DenialCode =
  | 'approval-expired'
  | 'approval-mismatch'
  | 'approval-required'
  | 'approval-used'
  | 'evidence-unavailable'
  | 'invalid-plan'
  | 'not-allowlisted'
  | 'operator-required'
  | 'ownership-denied'
  | 'plan-changed'
  | 'precondition-changed'
  | 'target-busy'
  | 'target-ineligible';

export class GovernanceDenied extends Error {
  readonly code: DenialCode;

  constructor(code: DenialCode) {
    super(code);
    this.code = code;
  }
}

export type ActionStatus = 'dispatching' | 'submitted' | 'verified' | 'failed';

export interface StoredApproval {
  approvalId: string;
  digest: string;
  subject: string;
  investigationId: string;
  operation: ControlPlan['operation'];
  targetRef: string;
  scopeDigest: string;
  runtimeKey: string;
  expiresAt: number;
  claimedAt: number | null;
  actionStatus: ActionStatus | null;
  dispatchAttributed: boolean;
  workloadState: WorkloadState;
}

export interface GovernanceEvidence {
  source: 'registry-dispatch' | 'registry-read-back' | 'runtime-probe';
  result: string;
  providerRequestId?: string;
}

export type UnclaimedApproval = Omit<StoredApproval, 'claimedAt' | 'actionStatus' | 'dispatchAttributed' | 'workloadState'>;

type StoreResult<T> = T | Promise<T>;

/** Persist issued approvals immutably and read claims and generation with strong consistency. */
export interface ApprovalStore {
  get(approvalId: string): StoreResult<StoredApproval | undefined>;
  issue(approval: UnclaimedApproval): StoreResult<void>;
  generation(runtimeKey: string): StoreResult<number>;
  /** Atomically consume an unused, unexpired approval, match generation, and reserve the Runtime. */
  claim(approvalId: string, generation: number, now: () => number): StoreResult<number>;
  /** Append private observations and update the action only if its prior state matches. */
  record(
    approvalId: string,
    previous: ActionStatus,
    next: ActionStatus,
    state: WorkloadState,
    now: number,
    observations: readonly GovernanceEvidence[],
  ): StoreResult<void>;
  receipt(approvalId: string): StoreResult<ActionReceipt>;
}

export function openPrivateDatabase(path: string): DatabaseSync {
  if (!path || path === ':memory:' || path.startsWith('file:')) {
    throw new Error('Configure a persistent local ledger file.');
  }
  const file = openSync(path, constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
  try {
    const metadata = fstatSync(file);
    if (!metadata.isFile() || (metadata.mode & 0o077) !== 0) {
      throw new Error('Use an owner-only file for the private approval ledger.');
    }
  } finally {
    closeSync(file);
  }
  return new DatabaseSync(path, { timeout: 5_000, enableForeignKeyConstraints: true });
}

const linkedDispatchReceipt = `SELECT 1 FROM evidence
  WHERE evidence.approvalId = approvals.approvalId AND source = 'registry-dispatch'
    AND result = 'accepted' AND providerRequestId IS NOT NULL AND providerRequestId <> ''`;

export class ApprovalLedger implements ApprovalStore {
  readonly #db: DatabaseSync;

  constructor(path: string) {
    this.#db = openPrivateDatabase(path);
    this.#db.exec(`
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS approvals (
        approvalId TEXT PRIMARY KEY,
        digest TEXT NOT NULL,
        subject TEXT NOT NULL,
        investigationId TEXT NOT NULL,
        operation TEXT NOT NULL,
        targetRef TEXT NOT NULL,
        scopeDigest TEXT NOT NULL,
        runtimeKey TEXT NOT NULL,
        expiresAt INTEGER NOT NULL,
        claimedAt INTEGER,
        actionStatus TEXT,
        workloadState TEXT NOT NULL DEFAULT 'unknown'
      );
      CREATE INDEX IF NOT EXISTS approvals_by_runtime ON approvals (runtimeKey, claimedAt);
      CREATE TABLE IF NOT EXISTS evidence (
        evidenceId TEXT PRIMARY KEY,
        approvalId TEXT NOT NULL REFERENCES approvals (approvalId),
        observedAt INTEGER NOT NULL,
        source TEXT NOT NULL,
        result TEXT NOT NULL,
        providerRequestId TEXT
      );
      CREATE INDEX IF NOT EXISTS evidence_by_approval ON evidence (approvalId, source);
      UPDATE approvals SET actionStatus = 'submitted'
      WHERE actionStatus = 'verified' AND NOT EXISTS (${linkedDispatchReceipt});
    `);
  }

  close() {
    this.#db.close();
  }

  get(approvalId: string): StoredApproval | undefined {
    const row = this.#db.prepare(`
      SELECT approvals.*, EXISTS (${linkedDispatchReceipt}) AS dispatchAttributed
      FROM approvals WHERE approvalId = ?
    `).get(approvalId);
    if (!row) return undefined;
    return { ...row, dispatchAttributed: row.dispatchAttributed === 1 } as unknown as StoredApproval;
  }

  issue(approval: UnclaimedApproval) {
    this.#db.prepare(`
      INSERT INTO approvals (approvalId, digest, subject, investigationId, operation, targetRef,
        scopeDigest, runtimeKey, expiresAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(approval.approvalId, approval.digest, approval.subject, approval.investigationId, approval.operation,
      approval.targetRef, approval.scopeDigest, approval.runtimeKey, approval.expiresAt);
  }

  generation(runtimeKey: string): number {
    return this.#db.prepare('SELECT COUNT(*) AS version FROM approvals WHERE runtimeKey = ? AND claimedAt IS NOT NULL')
      .get(runtimeKey)?.version as number;
  }

  claim(approvalId: string, generation: number, now: () => number): number {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const approval = this.get(approvalId);
      if (!approval) throw new GovernanceDenied('approval-required');
      if (approval.claimedAt !== null) throw new GovernanceDenied('approval-used');
      const pending = this.#db.prepare(`
        SELECT 1 FROM approvals WHERE runtimeKey = ? AND actionStatus IN ('dispatching', 'submitted')
      `).get(approval.runtimeKey);
      if (pending) throw new GovernanceDenied('target-busy');
      if (generation !== this.generation(approval.runtimeKey)) throw new GovernanceDenied('plan-changed');
      const claimedAt = now();
      if (claimedAt >= approval.expiresAt) throw new GovernanceDenied('approval-expired');
      this.#db.prepare(`
        UPDATE approvals SET claimedAt = ?, actionStatus = 'dispatching' WHERE approvalId = ?
      `).run(claimedAt, approvalId);
      this.#db.exec('COMMIT');
      return approval.expiresAt;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  record(
    approvalId: string,
    previous: ActionStatus,
    next: ActionStatus,
    state: WorkloadState,
    now: number,
    observations: readonly GovernanceEvidence[],
  ) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const { changes } = this.#db.prepare(`
        UPDATE approvals SET actionStatus = ?, workloadState = ? WHERE approvalId = ? AND actionStatus = ?
      `).run(next, state, approvalId, previous);
      if (changes > 0) {
        const insert = this.#db.prepare(`
          INSERT INTO evidence (evidenceId, approvalId, observedAt, source, result, providerRequestId)
          VALUES (?, ?, ?, ?, ?, ?)
        `);
        for (const evidence of observations) {
          insert.run(randomUUID(), approvalId, now, evidence.source, evidence.result, evidence.providerRequestId ?? null);
        }
      }
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  receipt(approvalId: string): ActionReceipt {
    const approval = this.get(approvalId);
    if (!approval?.actionStatus) throw new GovernanceDenied('approval-required');
    const evidenceIds = this.#db.prepare('SELECT evidenceId FROM evidence WHERE approvalId = ? ORDER BY rowid')
      .all(approvalId).map(({ evidenceId }) => evidenceId as string);
    return {
      investigationId: approval.investigationId,
      operation: approval.operation,
      status: approval.actionStatus === 'dispatching' ? 'submitted' : approval.actionStatus,
      workloadState: approval.workloadState,
      evidenceIds,
    };
  }
}
