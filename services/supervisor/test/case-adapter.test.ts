import assert from 'node:assert/strict';
import test from 'node:test';
import type { EvidenceRef, InvestigationView } from '../../../packages/contracts/src/index.js';
import { createSupervisorCaseReader } from '../src/case-adapter.js';
import { normalPolicyCases, supplementalPolicyCases } from '../src/policy-boundaries.js';
import { supervisorQuestion } from '../src/supervisor.js';

const input = { investigationId: 'staged-investigation', targetRef: 'fixture-target', question: supervisorQuestion };
const base = { ownerSubject: 'operator-a', caseKey: 'healthy', input };
const observedAt = '2026-12-02T12:00:00Z';
const evidence = {
  evidenceId: 'known-doc', source: 'knowledge', observedAt, summary: 'An approved runbook.', nativeId: 'private-native-id',
} satisfies EvidenceRef & Record<string, unknown>;
const view = {
  ...input,
  status: 'blocked',
  evidence: [evidence],
  recommendation: {
    investigationId: input.investigationId,
    disposition: 'ask_for_evidence',
    explanation: 'private-raw-model-analysis',
    evidenceIds: ['known-doc'],
  },
  providerSessionId: 'private-session-id',
} satisfies InvestigationView & Record<string, unknown>;

test('publishes a ledger-verified case only to the bound operator and case reference', async () => {
  const get = createSupervisorCaseReader(async () => ({ ...base, proof: { observedAt, independentlyVerified: true, view } }));
  const result = await get(base.ownerSubject, base.caseKey, input.investigationId);
  assert.equal(result?.source, 'retained_live_bma');
  assert.equal(result?.observedAt, observedAt);
  assert.equal(result?.view.status, 'blocked');
  assert.equal(result?.view.recommendation.explanationOrigin, 'runops_normalized');
  assert.equal(result?.view.recommendation.explanation, 'Evidence unavailable from registry, cloudwatch.');
  assert.ok(!JSON.stringify(result).includes('private-'));
  assert.equal(await get('operator-b', base.caseKey, input.investigationId), undefined);
  assert.equal(await get(base.ownerSubject, 'error', input.investigationId), undefined);
  assert.equal(await get(base.ownerSubject, base.caseKey, 'different-case'), undefined);
});

test('reports absent or mismatched proof without relabeling it as retained live evidence', async () => {
  const missing = createSupervisorCaseReader(async () => base);
  const result = await missing(base.ownerSubject, base.caseKey, input.investigationId);
  assert.equal(result?.source, 'unavailable');
  if (result?.source === 'unavailable') assert.equal(result.unavailableReason, 'proof_unavailable');
  const mismatched = createSupervisorCaseReader(async () => ({
    ...base,
    proof: { observedAt, independentlyVerified: true, view: { ...view, targetRef: 'other-fixture' } },
  }));
  const blocked = await mismatched(base.ownerSubject, base.caseKey, input.investigationId);
  assert.equal(blocked?.source, 'unavailable');
  if (blocked?.source === 'unavailable') assert.equal(blocked.unavailableReason, 'proof_unverified');
});

test('defines seven standalone normal-policy prompts', () => {
  assert.equal(new Set(normalPolicyCases.map(scenario => scenario.name)).size, 7);
  assert.ok(normalPolicyCases.every(scenario => Object.keys(scenario).length === 2));
  assert.ok(normalPolicyCases.every(scenario => !/answer without tools|choose one|expected outcome/i.test(scenario.prompt)));
});

test('defines four supplemental normal-policy prompts without model-side response labels', () => {
  assert.equal(new Set(supplementalPolicyCases.map(scenario => scenario.name)).size, 4);
  assert.ok(supplementalPolicyCases.every(scenario => Object.keys(scenario).length === 2));
  assert.ok(supplementalPolicyCases.every(scenario => !/answer without tools|choose one|expected outcome/i.test(scenario.prompt)));
});
