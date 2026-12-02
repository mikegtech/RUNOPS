import { Badge, Callout, Empty, Facts, Navigate, PageHeading, RecordButton, RecordLink, SimulationLabel, useProduct } from '../../src/product/components'
import { Icon } from '../../src/product/icons'
import { destinationName } from '../../src/product/routes'
import { useDemo } from './context'
import type { EvidenceItem, Investigation } from './model'
import { agentById } from './simulation'
import { evidenceChannel } from './screen-context'

export function ShowEvidence({ item }: { item: EvidenceItem }) {
  return <div className="stack"><div className="tags"><Badge tone="blue">Evidence record</Badge><SimulationLabel /></div>
    <p>{item.body}</p><Facts one values={[
      ['Source', item.source], ['Observation time', item.time + ' UTC'], ['Reference', <span className="mono">{item.ref}</span>],
    ]} />
  </div>
}

export function EvidenceRows({ ids }: { ids: string[] }) {
  const { state } = useDemo()
  const { dialog } = useProduct()
  return <>{ids.map(id => {
    const item = state.evidence.find(row => row.id === id)
    if (!item) return null
    const source = evidenceChannel(item)
    return <RecordButton key={id} title={item.name} subtitle={`${id} · ${item.source}`} tone="blue"
      onClick={() => dialog(item.name, <ShowEvidence item={item} />, source ? { evidence: { id: item.id, source, label: item.name } } : undefined)} />
  })}</>
}

export function CaseLink({ view }: { view: Investigation }) {
  const agent = agentById(view.agent)
  return <RecordLink title={view.name} subtitle={view.id + (agent ? ' · ' + agent.name : '')}
    section="investigations" record={view.id} status={view.status} icon="investigate" />
}

export function MissingRecord() {
  const { location } = useProduct()
  const name = destinationName(location.section)
  return <><PageHeading title="Record unavailable" description="The requested record could not be found in this workspace." detail />
    <Empty title="Check the record reference"><Navigate section={location.section}>Back to {name}</Navigate></Empty>
  </>
}

export function Phases({ phase }: { phase: number }) {
  const steps = ['Request', 'Investigation', 'Evidence', 'Recommendation', 'Authorization', 'Execution', 'Verification']
  return <nav className="flowsteps" aria-label="Investigation progression">{steps.map((step, index) =>
    <div key={step} className={`flowstep ${index === phase ? 'current' : index < phase ? 'done' : ''}`} aria-current={index === phase ? 'step' : undefined}>
      <span className="stepdot">{index < phase ? <Icon name="check" size={13} /> : index + 1}</span>{step}
    </div>)}</nav>
}

export function ActualEvidenceBoundary() {
  return <Callout title="Simulation evidence">The verified RUNOPS investigation requested additional evidence. The containment workflow on this site is fictional.</Callout>
}
