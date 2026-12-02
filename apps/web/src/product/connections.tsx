import { Badge, Box, Callout, Facts, PageHeading, useProduct } from './components'

export type Classification = 'Simulated' | 'Recorded and independently verified' | 'Live observation'
  | 'Unavailable' | 'Not configured' | 'Preview access pending'

export const integrations = [
  ['Amazon Quick', 'Assistant embedding'],
  ['Bedrock Managed Agents', 'Managed investigations'],
  ['AgentCore Runtime', 'Runtime observations'],
  ['AgentCore Gateway', 'Scoped MCP tools'],
  ['Agent Registry', 'Inventory discovery'],
  ['CloudWatch Omni', 'Telemetry and topology'],
  ['Coding Agent Insights', 'Engineering sessions'],
  ['AWS Continuum', 'Governance preview'],
  ['Agent Control Platform', 'Policy enforcement'],
  ['Governed Delivery Board', 'Work transport'],
] as const

export type Integration = typeof integrations[number][0]
export type Capability = { name: Integration; classification: Classification; detail: string; source?: string; observedAt?: string }

export function Connections({ records }: { records: Capability[] }) {
  const { dialog, mode } = useProduct()
  return <>
    <PageHeading title="Connections" description="Integration maturity and evidence for each managed service." />
    <Callout title={mode === 'showcase' ? 'Showcase capability records' : 'Operator capability records'}>
      {mode === 'showcase' ? 'Provider interactions run locally as fixtures. Live integration availability is shown separately.'
        : 'Status reflects this workspace’s available scoped observations and receipts.'}
    </Callout>
    <div className="tilegrid with-spacing">{integrations.map(([name, area]) => {
      const entry = records.find(record => record.name === name)
      const status = entry?.classification ?? 'Unavailable'
      return <button type="button" className="panel tile" key={name} onClick={() => dialog(name,
        <div className="stack"><Badge>{status}</Badge><p>{entry?.detail ?? 'A scoped capability record is unavailable.'}</p>
          <Facts values={[[ 'Surface', area ], ['Evidence source', entry?.source ?? 'Unavailable'],
            ['Observed at', entry?.observedAt ?? 'Unavailable']]} /></div>)}>
        <div className="tiletop"><Box icon="connect" /><Badge>{status}</Badge></div>
        <strong>{name}</strong><p>{area}</p>
      </button>
    })}</div>
  </>
}
