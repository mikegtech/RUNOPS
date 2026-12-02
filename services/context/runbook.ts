import { createHash } from 'node:crypto';
import type { RunbookTopic } from './contract.js';

type ReviewedRunbook = {
  sourceCommit: string;
  revision: string;
  sha256: string;
};

export function readPinnedRunbook(
  topic: RunbookTopic,
  approval: ReviewedRunbook | undefined,
  markdown: string | undefined,
) {
  const unavailable = { status: 'unavailable', reason: 'runbook_unapproved' } as const;
  if (!approval || !markdown || !/^[a-f0-9]{40}$/.test(approval.sourceCommit) ||
      !new RegExp(`^${topic}-r[1-9][0-9]*$`).test(approval.revision) ||
      createHash('sha256').update(markdown, 'utf8').digest('hex') !== approval.sha256) {
    return unavailable;
  }

  const [heading, ...body] = markdown.trimEnd().split('\n');
  if (!heading?.startsWith('# ')) return unavailable;
  const steps = body.filter(line => line && line !== '*Draft pending review.*');
  if (steps.length === 0 || steps.some((step, index) => !step.startsWith(`${index + 1}. `))) {
    return unavailable;
  }
  return {
    status: 'observed' as const,
    observation: {
      topic, title: heading.slice(2), steps: steps.map(step => step.slice(step.indexOf(' ') + 1)),
      sourceRevision: approval.revision,
    },
    privateReceipt: { sourceCommit: approval.sourceCommit, sha256: approval.sha256 },
  };
}
