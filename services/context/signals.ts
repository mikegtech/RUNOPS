import type { RuntimeSignalsObservation } from './contract.js';

const metricNames = {
  invocations: 'Invocations',
  errors: 'Errors',
  throttles: 'Throttles',
} as const;
type MetricId = keyof typeof metricNames;
type Dimension = { Name: string; Value: string };
type MetricQuery = {
  Id: MetricId;
  MetricStat: {
    Metric: { Namespace: 'AWS/Bedrock-AgentCore'; MetricName: string; Dimensions: Dimension[] };
    Period: 60;
    Stat: 'Sum';
  };
  ReturnData: true;
};
type QueryResult = {
  Id?: string;
  StatusCode?: string;
  Values?: number[];
  Timestamps?: Date[];
};
type MetricClient = (input: {
  StartTime: Date;
  EndTime: Date;
  MetricDataQueries: MetricQuery[];
  MaxDatapoints: 45;
}) => Promise<{ MetricDataResults?: QueryResult[]; NextToken?: string; requestId?: string }>;

export async function readBoundRuntimeSignals(
  dimensions: Partial<Record<MetricId, Dimension[]>> | undefined,
  query: MetricClient,
  now = new Date(),
) {
  const unavailable = { status: 'unavailable', reason: 'insufficient_evidence' } as const;
  const keys = Object.keys(metricNames) as MetricId[];
  const series = keys.flatMap(key => {
    const tuple = dimensions?.[key];
    return tuple?.length ? [{ key, tuple }] : [];
  });
  if (series.length === 0) return unavailable;

  const minute = 60_000;
  const end = new Date(Math.floor(now.getTime() / minute) * minute);
  const start = new Date(end.getTime() - 15 * minute);
  const response = await query({
    StartTime: start,
    EndTime: end,
    MaxDatapoints: 45,
    MetricDataQueries: series.map(({ key, tuple }) => ({
      Id: key,
      MetricStat: {
        Metric: {
          Namespace: 'AWS/Bedrock-AgentCore', MetricName: metricNames[key], Dimensions: tuple,
        },
        Period: 60,
        Stat: 'Sum',
      },
      ReturnData: true,
    })),
  });
  if (response.NextToken) return unavailable;

  const observation: RuntimeSignalsObservation = {
    windowStart: start.toISOString(),
    windowEnd: end.toISOString(),
    invocations: null,
    errors: null,
    throttles: null,
  };
  for (const { key } of series) {
    const matching = response.MetricDataResults?.filter(result => result.Id === key);
    const series = matching?.[0];
    const values = series?.Values;
    const timestamps = series?.Timestamps?.map(timestamp => timestamp.getTime());
    if (matching?.length !== 1 || series?.StatusCode !== 'Complete' || !values?.length ||
        !timestamps || timestamps.length !== values.length ||
        new Set(timestamps).size !== timestamps.length ||
        !timestamps.every(time => time >= start.getTime() && time < end.getTime() && time % minute === 0) ||
        !values.every(value => Number.isSafeInteger(value) && value >= 0)) {
      continue;
    }
    const total = values.reduce((sum, value) => sum + value, 0);
    if (Number.isSafeInteger(total)) observation[key] = total;
  }
  if (keys.every(key => observation[key] === null)) return unavailable;
  return {
    status: 'observed' as const,
    observation,
    privateReceipt: { requestId: response.requestId },
  };
}
