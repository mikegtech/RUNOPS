const { CloudWatchLogsClient, PutLogEventsCommand } = require('@aws-sdk/client-cloudwatch-logs');
const { createPrivateTrialHandler } = require('./services/context/lab.js');
const { readBoundRuntimeSignals } = require('./services/context/signals.js');
const runbooks = require('./reviewed-runbooks.json');

const logs = new CloudWatchLogsClient({ maxAttempts: 1 });
const binding = process.env.RUNOPS_CONTEXT_BINDING_JSON
  ? JSON.parse(process.env.RUNOPS_CONTEXT_BINDING_JSON)
  : undefined;
const metrics = process.env.RUNOPS_CONTEXT_METRIC_BINDING_JSON
  ? JSON.parse(process.env.RUNOPS_CONTEXT_METRIC_BINDING_JSON)
  : undefined;

const reads = {};
if (binding && metrics?.targetRef === binding.targetRef && metrics.region === process.env.AWS_REGION) {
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

exports.handler = createPrivateTrialHandler(binding, runbooks, async message => {
  const result = await logs.send(new PutLogEventsCommand({
    logGroupName: process.env.RUNOPS_CONTEXT_EVIDENCE_GROUP,
    logStreamName: 'evidence',
    logEvents: [{ timestamp: Date.now(), message }],
  }));
  if (result.rejectedLogEventsInfo || result.$metadata.httpStatusCode !== 200) {
    throw new Error('EVIDENCE_WRITE_FAILED');
  }
}, reads);
