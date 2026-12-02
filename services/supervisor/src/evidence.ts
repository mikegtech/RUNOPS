import type { EvidenceRef, EvidenceSource, StartInvestigation } from '../../../packages/contracts/src/index.js';
import { json, object } from './aws-http.js';
import { connectorLabel } from './bma-config.js';
import { sources } from './supervisor.js';
import type { SupervisorResult } from './supervisor.js';

const dispositions = ['observe', 'ask_for_evidence', 'propose_quarantine'] as const;

export interface BmaAssistantResponse {
  source: 'bma_assistant_final';
  text: string;
}

export function readAssistantResponse(items: Record<string, unknown>[]): BmaAssistantResponse | undefined {
  const final = items.findLast(item =>
    item.type === 'message' && item.role === 'assistant' && item.phase === 'final_answer');
  if (!Array.isArray(final?.content)) return undefined;
  const text = final.content
    .map(object)
    .filter(part => part?.type === 'output_text' && typeof part.text === 'string')
    .map(part => part?.text)
    .join('');
  if (text.trim()) return { source: 'bma_assistant_final', text };
}

function readToolOutput(output: unknown) {
  const parsed = json(output);
  const envelope = object(parsed);
  if (envelope?.isError === true) return undefined;
  const content = Array.isArray(parsed) ? parsed : envelope?.content;
  if (Array.isArray(content) && content.length === 1) {
    const part = object(content[0]);
    if (part?.type === 'text') return object(json(part.text));
  }
  return envelope;
}

function readBoundResult(
  item: Record<string, unknown>,
  input: StartInvestigation,
  source: EvidenceSource,
) {
  if (item.status !== 'completed' || item.error != null) return undefined;
  const args = object(json(item.arguments));
  if (args?.investigationId !== input.investigationId) return undefined;
  if (source === 'knowledge') {
    if (Object.keys(args).length !== 2 || !['runtime-degradation', 'verification-gap'].some(topic => topic === args.topic)) return undefined;
  } else if (Object.keys(args).length !== 1) {
    return undefined;
  }

  const result = readToolOutput(item.output);
  if (result?.investigationId === input.investigationId && result.targetRef === input.targetRef) return result;
}

function readEvidence(result: Record<string, unknown> | undefined, source: EvidenceSource): EvidenceRef | undefined {
  if (result?.status !== 'observed') return undefined;
  const evidence = object(result.evidence);
  if (!evidence || evidence.source !== source) return undefined;
  const { evidenceId, observedAt, summary, sourceRevision } = evidence;
  if (typeof evidenceId !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(evidenceId) ||
      typeof observedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(observedAt) ||
      !Number.isFinite(Date.parse(observedAt)) ||
      typeof summary !== 'string' || !summary.trim() || summary.length > 300 ||
      /[\r\n]|\barn:|https?:\/\/|\b\d{12}\b/i.test(summary) ||
      (sourceRevision !== undefined &&
        (source !== 'knowledge' || typeof sourceRevision !== 'string' || !/^[a-zA-Z0-9_.-]{1,96}$/.test(sourceRevision)))) {
    return undefined;
  }
  return { evidenceId, source, observedAt, summary, ...(sourceRevision === undefined ? {} : { sourceRevision }) };
}

export function collectEvidence(
  items: Record<string, unknown>[],
  input: StartInvestigation,
  tools: Record<EvidenceSource, string>,
) {
  const evidence = new Map<string, EvidenceRef>();
  const unavailable = new Set<EvidenceSource>();
  const toolTypes = ['command_execution', 'web_search_call', 'file_change', 'function_call', 'computer_use_call'];
  let unexpectedTool = false;
  for (const item of items) {
    if (item.type !== 'mcp_call') {
      unexpectedTool ||= toolTypes.includes(String(item.type));
      continue;
    }
    const source = sources.find(key => item.name === tools[key]);
    if (!source || item.server_label !== connectorLabel) {
      unexpectedTool = true;
      continue;
    }
    const result = readBoundResult(item, input, source);
    if (result?.status === 'unavailable' && result.evidence === undefined &&
        typeof result.reason === 'string' && /^[a-z0-9_-]{1,80}$/.test(result.reason)) {
      unavailable.add(source);
    }
    const observed = readEvidence(result, source);
    if (observed) {
      const previous = evidence.get(observed.evidenceId);
      if (previous && JSON.stringify(previous) !== JSON.stringify(observed)) {
        unexpectedTool = true;
      } else {
        evidence.set(observed.evidenceId, observed);
      }
    }
  }
  return { evidence: [...evidence.values()], unavailable, unexpectedTool };
}

export function readDecision(message: Record<string, unknown> | undefined): SupervisorResult['decision'] {
  const disposition = dispositions.find(value => value === message?.disposition);
  const evidenceIds = message?.evidenceIds;
  if (disposition && Array.isArray(evidenceIds) && evidenceIds.every(id => typeof id === 'string')) {
    return { disposition, evidenceIds };
  }
}
