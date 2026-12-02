import { Box, Button, Callout, PageHeading, useProduct } from './components'
import { getIntegration, type IntegrationId } from './help/catalog'
import { QualificationBadge, QualificationDetails } from './help/drawer'
import { qualificationsFor } from './help/qualification'

const connectedServices: IntegrationId[] = ['quick', 'bma', 'runtime', 'gateway', 'registry', 'omni', 'coding', 'continuum', 'acp', 'gdb']

export function Connections() {
  const { dialog, mode, qualifications } = useProduct()
  return <>
    <PageHeading title="Connections" description="Integration maturity and evidence for each managed service." />
    <Callout title={mode === 'showcase' ? 'Showcase capability records' : 'Operator capability records'}>
      {mode === 'showcase' ? 'Public interactions use local fixtures. Recorded AWS qualification is scoped to each observed capability.'
        : 'Status reflects scoped capability observations with their evidence source and date.'}
    </Callout>
    <div className="tilegrid with-spacing">{connectedServices.map(id => {
      const service = getIntegration(id)
      const records = qualificationsFor(id, mode, qualifications)
      return <button type="button" className="panel tile" key={id} onClick={() => dialog(service.name, <ConnectionDetails id={id} />, { integration: id })}>
        <div className="tiletop"><Box icon="connect" /><QualificationBadge state={records[0]?.state ?? 'Integration unavailable'} /></div>
        <strong>{service.name}</strong><p>{service.capability}</p>
      </button>
    })}</div>
  </>
}

function ConnectionDetails({ id }: { id: IntegrationId }) {
  const { openHelp, mode, qualifications } = useProduct()
  return <div className="stack">
    <p>{getIntegration(id).description}</p>
    <QualificationDetails records={qualificationsFor(id, mode, qualifications)} />
    <div className="actions"><Button icon="help" onClick={() => openHelp({ integration: id })}>Help &amp; AWS resources</Button></div>
  </div>
}
