import { createContext, useContext, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Icon, type IconName } from './icons'
import type { IntegrationId } from './help/catalog'
import type { ContextFocus, ObservabilityMetric, Subsection } from './help/context'
import type { Qualification } from './help/qualification'
import { destinationName, type Destination, type ProductLocation, type ProductMode, type Theme } from './routes'

export interface ProductActions {
  mode: ProductMode
  location: ProductLocation
  workspace: string
  environment: string
  theme: Theme
  setTheme(theme: Theme): void
  go(location: ProductLocation): void
  url(location: ProductLocation): string
  ask(prompt?: string): void
  openHelp(options?: { integration?: IntegrationId; general?: boolean; fromAssistant?: boolean; knowledge?: boolean }): void
  subsection?: Subsection
  setSubsection(subsection?: Subsection): void
  showAppearance(): void
  helpMetric: ObservabilityMetric
  setHelpMetric(metric: ObservabilityMetric): void
  qualifications: Qualification[]
  dialog(title: string, content: ReactNode, focus?: ContextFocus): void
  dismiss(): void
  notify(text: string): void
}

export const ProductContext = createContext<ProductActions | null>(null)
export function useProduct() {
  const value = useContext(ProductContext)
  if (!value) throw new Error('RUNOPS product context required.')
  return value
}

export function Button({ icon, variant = '', children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>
  & { icon?: IconName; variant?: string }) {
  return <button type="button" {...props} className={`btn ${variant} ${className}`}>{icon && <Icon name={icon} size={16} />}{children}</button>
}

export function IconButton({ icon, label, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>
  & { icon: IconName; label: string }) {
  return <button type="button" {...props} className={`iconbtn ${className}`} title={label} aria-label={label}><Icon name={icon} size={18} /></button>
}

export function Navigate({ section, record, className = 'linkbtn', children, current }: {
  section: Destination; record?: string; className?: string; children: ReactNode; current?: boolean
}) {
  const { go, url } = useProduct()
  const target = { section, record }
  return <a className={className} aria-current={current ? 'page' : undefined} href={url(target)} onClick={event => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    go(target)
  }}>{children}</a>
}

export function Box({ icon, tone = 'green' }: { icon: IconName; tone?: string }) {
  return <span className={`boxicon tone-${tone}`}><Icon name={icon} size={17} /></span>
}

export function Badge({ children, tone }: { children: string; tone?: string }) {
  const color = tone ?? (/critical|offline|rejected|invalidated|denied|quarantined/i.test(children) ? 'red'
    : /pending|degraded|high|medium|missing|review|expired|watch|incomplete|awaiting|untrusted|unavailable|not configured|uncertain/i.test(children)
      ? 'amber' : /healthy|verified|authorized|ready|connected|live observation/i.test(children) ? 'green' : 'blue')
  return <span className={`status tone-${color}`}><i className="dot" />{children}</span>
}

export function SimulationLabel() {
  return <span className="demo" title="Synthetic demonstration data"><Icon name="flask" size={13} />Synthetic data</span>
}

export function PageHeading({ title, description, tools, detail, overview }: {
  title: string; description: string; tools?: ReactNode; detail?: boolean; overview?: boolean
}) {
  const { location } = useProduct()
  return <>
    {detail && <div className="breadcrumb"><Navigate section={location.section}>{destinationName(location.section)}</Navigate>
      <Icon name="chev" size={12} /><span>{location.record}</span></div>}
    <header className={`pagehead${overview ? ' overview-title' : ''}`}>
      <div><h1>{title}</h1><p>{description}</p></div>
      {tools && <div className="headtools">{tools}</div>}
    </header>
  </>
}

export function Panel({ title, action, description, children }: {
  title: string; action?: ReactNode; description?: string; children: ReactNode
}) {
  return <section className="panel">
    <header className="panelhead"><div><h2>{title}</h2>{description && <p className="meta">{description}</p>}</div>{action}</header>
    <div className="panelbody">{children}</div>
  </section>
}

export function Facts({ values, one = false }: { values: ReadonlyArray<readonly [string, ReactNode]>; one?: boolean }) {
  return <dl className={`facts${one ? ' one' : ''}`}>{values.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
}

export function Callout({ title, children, warning = false }: { title: string; children?: ReactNode; warning?: boolean }) {
  return <div className={`callout${warning ? ' warn' : ''}`}><Icon name={warning ? 'alert' : 'security'} size={17} />
    <div><strong>{title}</strong>{children && <p>{children}</p>}</div>
  </div>
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty"><h3>{title}</h3><p>{children}</p></div>
}

type RecordProps = { title: string; subtitle: string; status?: string; icon?: IconName; tone?: string }
function RecordContent({ title, subtitle, status, icon = 'document', tone }: RecordProps) {
  return <><Box icon={icon} tone={tone} /><span className="rowcopy"><strong>{title}</strong><small>{subtitle}</small></span>
    {status && <Badge>{status}</Badge>}<span className="chevron"><Icon name="chev" size={13} /></span></>
}

export function RecordLink(props: RecordProps & { section: Destination; record?: string }) {
  return <Navigate section={props.section} record={props.record} className="recordrow"><RecordContent {...props} /></Navigate>
}

export function RecordButton({ onClick, ...props }: RecordProps & { onClick(): void }) {
  return <button className="recordrow" type="button" onClick={onClick}><RecordContent {...props} /></button>
}

export function Filter({ name, values, value, change }: {
  name: string; values: readonly string[]; value: string; change(value: string): void
}) {
  return <select className="filterfield" aria-label={name} value={value} onChange={event => change(event.currentTarget.value)}>
    {values.map(option => <option key={option}>{option}</option>)}
  </select>
}

export function Tabs({ values, value, change, segment = false }: {
  values: readonly string[]; value: string; change(value: string): void; segment?: boolean
}) {
  return <div className={segment ? 'segment' : 'tabs'} aria-label={segment ? 'View options' : 'Record sections'}>
    {values.map(option => <button type="button" key={option} aria-pressed={option === value}
      className={option === value ? 'on' : undefined} onClick={() => change(option)}>{option}</button>)}
  </div>
}

export function DataTable({ headers, rows }: { headers: readonly string[]; rows: { key: string; cells: ReactNode[] }[] }) {
  return <div className="tablewrap"><table><thead><tr>{headers.map(title => <th key={title} scope="col">{title}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={row.key}>{row.cells.map((cell, index) => <td key={headers[index]}>{cell}</td>)}</tr>)}</tbody>
  </table></div>
}

export function Timeline({ events }: { events: Array<readonly [string, string, string]> }) {
  return <ol className="timeline">{events.map(([time, title, body], index) => <li key={index}>
    <span className="mono">{time}</span><div><strong>{title}</strong><p>{body}</p></div>
  </li>)}</ol>
}
