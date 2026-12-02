import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ProbePurpose, ProbeResult } from './index.ts';
import { openPrivateDatabase } from './ledger.ts';

export interface ProbeEvidence extends ProbeResult {
  cleanup: 'not-needed' | 'stopped' | 'unverified';
  cleanupRequestId?: string;
}

export type ProbeClaim = { state: 'reserved' } | { state: 'unavailable' } |
  { state: 'observed'; result: ProbeResult };

/** Stateful implementation must share an atomic budget across service instances for the exercise. */
export interface ProbeStore {
  reserve(scope: { exerciseId: string; runtimeArn: string; maxInvocations: number },
    purpose: ProbePurpose, sessionId: string): ProbeClaim | Promise<ProbeClaim>;
  complete(sessionId: string, evidence: ProbeEvidence): void | Promise<void>;
}

export class ProbeLedger implements ProbeStore {
  readonly #db: DatabaseSync;

  constructor(path: string) {
    this.#db = openPrivateDatabase(path);
    this.#db.exec(`
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS probe_exercises (
        exerciseId TEXT PRIMARY KEY,
        runtimeDigest TEXT NOT NULL,
        maxInvocations INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS probe_attempts (
        sessionId TEXT PRIMARY KEY,
        exerciseId TEXT NOT NULL REFERENCES probe_exercises (exerciseId),
        purpose TEXT NOT NULL,
        expected TEXT NOT NULL,
        startedAt INTEGER NOT NULL,
        finishedAt INTEGER,
        outcome TEXT,
        invokeRequestId TEXT,
        cleanup TEXT,
        cleanupRequestId TEXT
      );
      CREATE INDEX IF NOT EXISTS probe_attempts_by_exercise
        ON probe_attempts (exerciseId, purpose, outcome);
    `);
  }

  close() {
    this.#db.close();
  }

  reserve(scope: { exerciseId: string; runtimeArn: string; maxInvocations: number },
    purpose: ProbePurpose, sessionId: string): ProbeClaim {
    const { exerciseId, runtimeArn, maxInvocations } = scope;
    const runtimeDigest = createHash('sha256').update(runtimeArn).digest('hex');
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      this.#db.prepare(`
        INSERT INTO probe_exercises (exerciseId, runtimeDigest, maxInvocations) VALUES (?, ?, ?)
        ON CONFLICT (exerciseId) DO NOTHING
      `).run(exerciseId, runtimeDigest, maxInvocations);
      const exercise = this.#db.prepare('SELECT * FROM probe_exercises WHERE exerciseId = ?').get(exerciseId);
      if (exercise?.runtimeDigest !== runtimeDigest || exercise.maxInvocations !== maxInvocations) {
        throw new Error('The probe exercise scope or budget changed.');
      }
      const observed = this.#db.prepare(`
        SELECT invokeRequestId FROM probe_attempts WHERE exerciseId = ? AND purpose = ?
          AND expected = ? AND outcome = ?
      `).get(exerciseId, purpose.key, purpose.expected, purpose.expected);
      let decision: ProbeClaim = { state: 'unavailable' };
      if (observed) {
        decision = {
          state: 'observed',
          result: { outcome: purpose.expected, providerRequestId: typeof observed.invokeRequestId === 'string' ? observed.invokeRequestId : undefined },
        };
      } else {
        const usage = this.#db.prepare(`
          SELECT COUNT(*) AS attempts, COUNT(CASE WHEN outcome IS NULL OR cleanup = 'unverified' THEN 1 END) AS pending
          FROM probe_attempts WHERE exerciseId = ?
        `).get(exerciseId);
        if (usage?.pending === 0 && Number(usage.attempts) < maxInvocations) {
          this.#db.prepare(`
            INSERT INTO probe_attempts (sessionId, exerciseId, purpose, expected, startedAt)
            VALUES (?, ?, ?, ?, ?)
          `).run(sessionId, exerciseId, purpose.key, purpose.expected, Date.now());
          decision = { state: 'reserved' };
        }
      }
      this.#db.exec('COMMIT');
      return decision;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  complete(sessionId: string, evidence: ProbeEvidence) {
    const { changes } = this.#db.prepare(`
      UPDATE probe_attempts SET finishedAt = ?, outcome = ?, invokeRequestId = ?,
        cleanup = ?, cleanupRequestId = ? WHERE sessionId = ? AND outcome IS NULL
    `).run(Date.now(), evidence.outcome, evidence.providerRequestId ?? null, evidence.cleanup,
      evidence.cleanupRequestId ?? null, sessionId);
    if (changes !== 1) throw new Error('The probe attempt could not be recorded.');
  }
}
