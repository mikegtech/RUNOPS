const { CloudWatchLogsClient, GetLogEventsCommand, PutLogEventsCommand } = require('@aws-sdk/client-cloudwatch-logs');
const { createPrivateTrialHandler } = require('./services/context/lab.js');
const { readBoundRegistry } = require('./services/context/registry.js');
const { readBoundRuntimeSignals } = require('./services/context/signals.js');
const { readRecordedProbe } = require('./services/context/probe.js');
const runbooks = require('./reviewed-runbooks.json');

const logs = new CloudWatchLogsClient({ maxAttempts: 1 });

function bindSourceReads(targetRef) {
  const metrics = process.env.RUNOPS_CONTEXT_METRIC_BINDING_JSON
    ? JSON.parse(process.env.RUNOPS_CONTEXT_METRIC_BINDING_JSON)
    : undefined;
  const registry = process.env.RUNOPS_CONTEXT_REGISTRY_BINDING_JSON
    ? JSON.parse(process.env.RUNOPS_CONTEXT_REGISTRY_BINDING_JSON)
    : undefined;
  const probe = process.env.RUNOPS_CONTEXT_PROBE_BINDING_JSON
    ? JSON.parse(process.env.RUNOPS_CONTEXT_PROBE_BINDING_JSON)
    : undefined;

  const reads = {};
  if (registry?.targetRef === targetRef && registry.region === process.env.AWS_REGION) {
    const {
      AgentRegistryControlClient, GetRegistryCommand, GetRegistryRecordCommand,
    } = require('@aws-sdk/client-agent-registry-control');
    const {
      AgentRegistryClient, BatchGetDiscoverableRegistryRecordCommand,
    } = require('@aws-sdk/client-agent-registry');
    const control = new AgentRegistryControlClient({ maxAttempts: 1 });
    const discovery = new AgentRegistryClient({ maxAttempts: 1 });
    const read = async (client, command) => {
      const value = await client.send(command);
      return { value, requestId: value.$metadata.requestId };
    };
    reads.inspectRegistry = async () => readBoundRegistry(registry, {
      getRegistry: input => read(control, new GetRegistryCommand(input)),
      getRegistryRecord: input => read(control, new GetRegistryRecordCommand(input)),
      batchGetDiscoverableRecord: async input => {
        const result = await read(discovery, new BatchGetDiscoverableRegistryRecordCommand(input));
        return {
          ...result,
          value: {
            registryRecords: result.value.registryRecords ?? [],
            errors: result.value.errors ?? [],
          },
        };
      },
    });
  }
  if (probe?.targetRef === targetRef && probe.region === process.env.AWS_REGION) {
    reads.readRuntimeSignals = async () => readRecordedProbe(probe, async window => {
      const response = await logs.send(new GetLogEventsCommand({
        logGroupName: process.env.RUNOPS_CONTEXT_EVIDENCE_GROUP,
        logStreamName: probe.logStreamName,
        startFromHead: true,
        limit: 10,
        ...window,
      }));
      return { messages: (response.events ?? []).map(event => event.message ?? ''), requestId: response.$metadata.requestId };
    });
  } else if (metrics?.targetRef === targetRef && metrics.region === process.env.AWS_REGION) {
    const { CloudWatchClient, GetMetricDataCommand } = require('@aws-sdk/client-cloudwatch');
    const cloudwatch = new CloudWatchClient({ maxAttempts: 1 });
    reads.readRuntimeSignals = async () => readBoundRuntimeSignals(metrics.dimensions, async input => {
      const response = await cloudwatch.send(new GetMetricDataCommand(input));
      return {
        MetricDataResults: response.MetricDataResults,
        NextToken: response.NextToken,
        requestId: response.$metadata.requestId,
      };
    });
  }
  return reads;
}

exports.handler = createPrivateTrialHandler(process.env.RUNOPS_CONTEXT_BINDING_JSON, runbooks, async message => {
  const result = await logs.send(new PutLogEventsCommand({
    logGroupName: process.env.RUNOPS_CONTEXT_EVIDENCE_GROUP,
    logStreamName: 'evidence',
    logEvents: [{ timestamp: Date.now(), message }],
  }));
  if (result.rejectedLogEventsInfo || result.$metadata.httpStatusCode !== 200) {
    throw new Error('EVIDENCE_WRITE_FAILED');
  }
}, bindSourceReads);
