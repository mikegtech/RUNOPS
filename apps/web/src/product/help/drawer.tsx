import { useEffect, useRef, useState, type RefObject } from 'react'
import { Box, Badge, Button, Facts, IconButton } from '../components'
import { Icon } from '../icons'
import type { ProductLocation } from '../routes'
import { catalog, downloadCatalog, getIntegration, type IntegrationId } from './catalog'
import { contextLabel, providerNames, resolveResources, threadKey, type HelpContext, type ObservabilityMetric } from './context'
import { curatedKnowledge, knowledgeSuggestions, selectKnowledgeIntegration, type Citation } from './knowledge'
import { qualificationsFor, type Maturity, type Qualification } from './qualification'
import './help.css'

export type HelpTab = 'resources' | 'knowledge' | 'general' | 'maturity'
export type HelpSelection = { tab: HelpTab; service?: IntegrationId }
export type HelpTourStop = { route: ProductLocation; metric?: ObservabilityMetric; integration?: IntegrationId }

type Entry = { role: 'You' | 'AWS Knowledge · illustrative response'; text: string; scope?: string; citations?: Citation[] }
type Conversation = { draft: string; messages: Entry[] }
interface Props {
  element: RefObject<HTMLDialogElement | null>
  context?: HelpContext
  selection: HelpSelection
  select(selection: HelpSelection): void
  visible: boolean
  close(minimize?: boolean): void
  operational(): void
  browse(): void
  tour(stop: HelpTourStop): void
  walkthrough(): void
  notify(text: string): void
  extraQualifications: Qualification[]
}

export function ResourceLink({ title, url, description, className = 'resource-link' }: Citation & { description?: string; className?: string }) {
  return <a className={className} href={url} target="_blank" rel="noopener noreferrer" aria-label={title + ' (opens in a new tab)'}>
    <span>{title}{description && <small>{description}</small>}</span><Icon name="external" size={14} />
  </a>
}

export function QualificationBadge({ state }: { state: Maturity }) {
  const tone = state === 'Available and independently verified' ? 'green'
    : /unavailable|pending/i.test(state) ? 'amber' : /Future|Simulated/.test(state) ? 'gray' : 'blue'
  return <Badge tone={tone}>{state}</Badge>
}

export function QualificationDetails({ records }: { records: Qualification[] }) {
  return <>{records.map(record => <section className="qualification-entry" key={record.id}>
    <strong>{record.capability}</strong><div className="qualification-line"><QualificationBadge state={record.state} /></div>
    <p>{record.summary}</p>
    <Facts values={[[ 'Scope', record.scope ], ['Observation date', record.observedOn],
      ['Source', record.source.url ? <ResourceLink title={record.source.label} url={record.source.url} /> : record.source.label]]} />
  </section>)}</>
}

export function HelpDrawer({ element, context, selection, select, visible, close, operational, browse, tour, walkthrough, notify, extraQualifications }: Props) {
  const { tab, service } = selection
  const [expanded, setExpanded] = useState(false)
  const [threads, setThreads] = useState<Record<string, Conversation>>({})
  const closeButton = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const resourceTab = useRef<HTMLButtonElement>(null)
  const knowledgeTab = useRef<HTMLButtonElement>(null)
  const key = context ? threadKey(context, service) : ''
  const conversation = threads[key] ?? { draft: '', messages: [] }
  const resolved = context ? resolveResources(context) : undefined

  useEffect(() => {
    if (!visible) return
    closeButton.current?.focus({ preventScroll: true })
    const viewport = window.visualViewport
    if (!viewport) return
    const sync = () => {
      element.current?.style.setProperty('--visual-height', Math.round(viewport.height) + 'px')
      element.current?.style.setProperty('--visual-top', Math.round(viewport.offsetTop) + 'px')
    }
    sync()
    viewport.addEventListener('resize', sync)
    viewport.addEventListener('scroll', sync)
    return () => {
      viewport.removeEventListener('resize', sync)
      viewport.removeEventListener('scroll', sync)
    }
  }, [visible, element])

  useEffect(() => { if (panel.current) panel.current.scrollTop = 0 }, [tab, key])
  useEffect(() => {
    if (visible && tab === 'knowledge' && conversation.messages.length && panel.current) panel.current.scrollTop = panel.current.scrollHeight
  }, [conversation.messages.length])

  function send(question: string, suggested?: IntegrationId) {
    const text = question.trim().slice(0, 1600)
    if (!text || !resolved || !context) return
    const selected = service ?? context.integration
    const candidates = resolved.direct.map(item => item.id)
    const integration = suggested ?? selectKnowledgeIntegration(text, selected, candidates)
    const scope = integration && selected && integration !== selected
      ? `Answer context changed from ${getIntegration(selected).name} to ${getIntegration(integration).name}.`
      : integration ? getIntegration(integration).name : undefined
    const answer = integration ? curatedKnowledge.answer({ question: text, integration }) : {
      text: candidates.length || selected ? 'Which integration should I focus on? Pick a contextual question below or name the service.'
        : resolved.note ?? 'Choose a specific record or connection to ask about its documentation.',
      citations: [],
    }
    const replies: Entry[] = [{ role: 'You', text }, { role: 'AWS Knowledge · illustrative response', scope, ...answer }]
    setThreads(previous => ({ ...previous, [key]: {
      draft: '', messages: [...(previous[key]?.messages ?? []), ...replies].slice(-40),
    } }))
    input.current?.focus({ preventScroll: true })
  }

  const records = (id: IntegrationId) => qualificationsFor(id, context?.mode ?? 'showcase', extraQualifications)
  const goBack = () => select({ tab: 'resources' })
  return <dialog id="help-drawer" ref={element} className={expanded ? 'expanded' : undefined} aria-labelledby="help-title"
    onCancel={event => { event.preventDefault(); close() }} onClick={event => {
      if (event.target !== event.currentTarget) return
      const bounds = event.currentTarget.getBoundingClientRect()
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close()
    }}>
    {context && resolved && <>
      <header className="chathead help-head"><Box icon="help" /><div><h2 id="help-title">Help &amp; Resources</h2><small>Learn in the flow of work</small></div>
        <div className="actions">
          <IconButton icon="min" label="Minimize Help" onClick={() => close(true)} />
          <IconButton icon="expand" label={expanded ? 'Collapse Help' : 'Expand Help'} className="expandbtn" aria-pressed={expanded} onClick={() => setExpanded(!expanded)} />
          <button type="button" className="iconbtn" aria-label="Close Help" title="Close Help" ref={closeButton} onClick={() => close()}><Icon name="close" size={18} /></button>
        </div>
      </header>
      <div className="help-context"><Icon name="layers" size={14} /><span>{contextLabel(context)}</span></div>
      <div className="help-tabs" role="tablist" aria-label="Help sections" onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const next = event.key === 'Home' ? 'resources' : event.key === 'End' ? 'knowledge' : tab === 'knowledge' ? 'resources' : 'knowledge'
        select({ tab: next, service })
        ;(next === 'resources' ? resourceTab : knowledgeTab).current?.focus()
      }}>
        <button type="button" role="tab" id="help-resources-tab" aria-controls="help-panel" aria-selected={tab !== 'knowledge'}
          ref={resourceTab} tabIndex={tab !== 'knowledge' ? 0 : -1} onClick={() => select({ tab: 'resources', service })}><Icon name="book" size={16} />Resources</button>
        <button type="button" role="tab" id="help-knowledge-tab" aria-controls="help-panel" aria-selected={tab === 'knowledge'}
          ref={knowledgeTab} tabIndex={tab === 'knowledge' ? 0 : -1} onClick={() => select({ tab: 'knowledge', service })}><Icon name="assistant" size={16} />Ask AWS Knowledge</button>
      </div>
      <div id="help-panel" className="help-scroll" role="tabpanel" tabIndex={0} ref={panel}
        aria-labelledby={tab === 'knowledge' ? 'help-knowledge-tab' : 'help-resources-tab'}>
        {tab === 'knowledge' ? <>
          <div className="knowledge-intro"><span className="knowledge-symbol"><Icon name="book" size={22} /></span>
            <h3>Understand the architecture.<br />Build with confidence.</h3><p>A dedicated guide to AWS services and RUNOPS integration patterns.</p>
            <div className="qualification-line"><QualificationBadge state="Future capability" /><QualificationBadge state="Simulated demonstration" /></div></div>
          <div className="knowledge-scope"><Icon name="layers" size={14} />{service ? getIntegration(service).name : 'All resources for this context'}
            {service && <button type="button" className="textbtn" onClick={() => select({ tab: 'knowledge' })}>Clear service</button>}</div>
          <div className="read-only-note"><Icon name="security" size={15} />Read-only knowledge. No operational authority.</div>
          <div className="knowledge-log" role="log" aria-label="Simulated AWS Knowledge conversation">{conversation.messages.map((message, index) =>
            <article key={index} className={message.role === 'You' ? 'knowledge-message user' : 'knowledge-message'}>
              <strong>{message.role}</strong>{message.scope && <small className="meta">{message.scope}</small>}<p>{message.text}</p>
              {!!message.citations?.length && <div className="knowledge-citations">{message.citations.map((citation, index) => <ResourceLink key={citation.url}
                title={index + 1 + '. ' + citation.title} url={citation.url} />)}</div>}
            </article>)}</div>
          {conversation.messages.length > 0 && <button type="button" className="help-back" onClick={() => {
            setThreads(previous => ({ ...previous, [key]: { draft: '', messages: [] } }))
            input.current?.focus()
          }}><Icon name="refresh" size={14} />Restart this example</button>}
          {(!conversation.messages.length || !conversation.messages.at(-1)?.scope) &&
            <div className="knowledge-suggestions">{knowledgeSuggestions(context, service).map(question => <button type="button"
              key={question.text} onClick={() => send(question.text, question.integration)}>
              {question.text}<Icon name="chev" size={14} />
            </button>)}</div>}
        </> : tab === 'general' ? <GeneralHelp context={context} tour={tour} walkthrough={walkthrough} notify={notify} />
          : tab === 'maturity' ? <>
            <button type="button" className="help-back" onClick={goBack}><Icon name="back" size={15} />Contextual resources</button>
            <div className="help-sectionhead"><h3>Evidence before confidence.</h3></div>
            <p className="help-copy">Qualification attaches to an observed capability, scope and evidence source.</p>
            {catalog.maturityDefinitions.map(({ state, definition }) => <section key={state} className="maturity-row">
              <QualificationBadge state={state as Maturity} /><p>{definition}</p></section>)}
          </> : service ? <ServiceGuide id={service} records={records(service)} back={goBack} ask={() => {
            select({ tab: 'knowledge', service })
            requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
          }} /> : <>
            <section className="help-about"><span className="eyebrow">ABOUT THIS SCREEN</span>
              <h3>{context.subsection === 'appearance' ? 'Appearance' : context.evidence?.label ?? context.recordName ?? contextLabel(context)}</h3><p>{resolved.note ?? resolved.screen.purpose}</p>
              {context.subsection !== 'appearance' && (context.record?.kind === 'agent' && context.agent?.provider || context.record?.kind === 'investigation' && context.record.executor) &&
                <div className="agent-help-line"><Icon name="layers" size={14} />
                  {context.record.kind === 'investigation' && context.record.executor ? providerNames[context.record.executor] :
                    context.agent?.provider && providerNames[context.agent.provider]}
                  {context.record.kind === 'agent' && context.agent?.discovery && <> · {context.agent.discovery === 'registry' ? 'AWS Registry' : 'Application session'}</>}
                </div>}
              <details><summary>What to know<Icon name="down" size={14} /></summary>
                <dl className="help-explainer"><dt>What you’re seeing</dt><dd>{resolved.screen.represents}</dd><dt>Things you can do</dt><dd>{resolved.screen.actions}</dd>
                  <dt>Terminology</dt><dd>{resolved.screen.terms}</dd><dt>Operational boundary</dt><dd>{resolved.screen.boundary}</dd></dl></details>
            </section>
            {!!resolved.direct.length && <>
              <div className="help-sectionhead"><div><h3>Relevant integrations</h3><p>Selected for this view.</p></div>
                <span className="help-count">{resolved.direct.length}</span></div>
              <div className="catalog-note"><Icon name="info" size={15} />Documentation explains a service. Qualification describes what RUNOPS has proven.</div>
              {resolved.direct.map(item => <ServiceCard id={item.id} reason={item.reason} records={records(item.id)} key={item.id} open={() => {
                select({ tab: 'resources', service: item.id })
                requestAnimationFrame(() => panel.current?.focus())
              }} />)}
            </>}
            {!!resolved.supporting.length && <details className="implementation-guide">
              <summary>Supporting integrations<Icon name="down" size={14} /></summary>
              {resolved.supporting.map(item => <ServiceCard id={item.id} reason={item.reason} records={records(item.id)} key={item.id}
                open={() => select({ tab: 'resources', service: item.id })} />)}
            </details>}
            <Button variant="sm" icon="connect" onClick={browse}>Browse all integrations</Button>
            {!!resolved.providers.length && <section className="general-block"><h4>Model-provider resources</h4>
              {resolved.providers.map(resource => <ResourceLink key={resource.id} {...resource} />)}</section>}
            <button type="button" className="qualification-link" onClick={() => select({ tab: 'maturity' })}><Icon name="security" size={16} />
              How to read integration maturity<Icon name="chev" size={14} /></button>
          </>}
      </div>
      {tab === 'knowledge' && <div className="composer knowledge-composer">
        <form onSubmit={event => { event.preventDefault(); send(conversation.draft) }}>
          <textarea id="knowledge-question" ref={input} rows={1} aria-label="Ask AWS Knowledge" maxLength={1600}
            value={conversation.draft} placeholder="Ask about this architecture…" onChange={event => {
              const draft = event.currentTarget.value
              setThreads(previous => ({ ...previous, [key]: { draft, messages: previous[key]?.messages ?? [] } }))
            }} />
          <Button type="submit" variant="primary" aria-label="Send knowledge question" disabled={!conversation.draft.trim()}><Icon name="up" size={18} /></Button>
        </form><small className="meta">Curated offline examples · No live AWS or model connection</small>
      </div>}
      <footer className="help-footer">
        <button type="button" onClick={() => select({ tab: 'general' })}><Icon name="help" size={15} />General RUNOPS help</button>
        <button type="button" onClick={operational}>Operational assistant<Icon name="chev" size={14} /></button>
      </footer>
    </>}
  </dialog>
}

function ServiceCard({ id, reason, records, open }: { id: IntegrationId; reason: string; records: Qualification[]; open(): void }) {
  const service = getIntegration(id)
  return <article className="resource-card"><header><Box icon={service.icon} /><div><h4>{service.name}</h4><span className="meta">{service.capability}</span></div></header>
    <p>{reason}</p><div className="qualification-line">
      {[...new Set(records.map(row => row.state))].map(state => <QualificationBadge key={state} state={state} />)}</div>
    <div className="resource-quicklinks">{service.resources.slice(0, 2).map(resource => <ResourceLink key={resource.id} {...resource} />)}</div>
    <button className="resource-more" type="button" onClick={open}>Integration guide &amp; qualification<Icon name="chev" size={15} /></button>
  </article>
}

function ServiceGuide({ id, records, back, ask }: { id: IntegrationId; records: Qualification[]; back(): void; ask(): void }) {
  const service = getIntegration(id)
  const groups = [...new Set(service.resources.map(resource => resource.category))]
  return <>
    <button type="button" className="help-back" onClick={back}><Icon name="back" size={15} />All contextual resources</button>
    <div className="service-heading"><Box icon={service.icon} /><span className="eyebrow">{service.kind === 'aws' ? 'AWS INTEGRATION GUIDE' : 'RUNOPS architecture'}</span>
      <h3>{service.name}</h3><p>{service.description}</p></div>
    <section className="qualification-box"><div className="help-sectionhead"><h4>Qualification in RUNOPS</h4><Icon name="security" size={17} /></div>
      <QualificationDetails records={records} />
      <ResourceLink title="Review the RUNOPS evidence & architecture" url={service.architecture} description={'Pinned repository reference · ' + catalog.repositoryRevision.slice(0, 7)} />
    </section>
    <dl className="help-explainer service-purpose"><dt>Why RUNOPS uses it</dt><dd>{service.why}</dd><dt>Applicable capability</dt><dd>{service.capability}</dd></dl>
    <details className="implementation-guide"><summary>Implementation path<Icon name="down" size={14} /></summary>
      <ol>{service.guidance.steps.map(step => <li key={step}>{step}</li>)}</ol>
      <strong>When it does not work</strong><p>{service.guidance.check}</p>
      <ResourceLink title="Read the RUNOPS implementation reference" url={service.architecture} />
    </details>
    <button type="button" className="ask-service" onClick={ask}><Icon name="book" size={18} />Ask AWS Knowledge about {service.short}<Icon name="chev" size={16} /></button>
    <div className="help-sectionhead"><h3>Official resources</h3><span className="meta">{service.resources.length} links</span></div>
    {groups.map((category, index) => {
      const resources = service.resources.filter(resource => resource.category === category)
      return <details className="resource-group" key={category} open={index < 2}>
        <summary>{category}<span>{resources.length}</span><Icon name="down" size={14} /></summary>
        {resources.map(resource => <ResourceLink key={resource.id} {...resource} description={resource.description || new URL(resource.url).hostname} />)}
      </details>
    })}
    {!groups.length && <p className="meta">This is a RUNOPS architecture reference.</p>}
    {service.consoleUrl ? <ResourceLink title="Open AWS console" url={service.consoleUrl} className="console-link" description="Separate AWS sign-in required" />
      : <p className="help-review">A service-specific console destination is unavailable for this integration.</p>}
    <p className="help-review">Official links reviewed {catalog.reviewDate}. Pricing is maintained by the provider.</p>
  </>
}

function GeneralHelp({ context, tour, walkthrough, notify }: Pick<Props, 'tour' | 'walkthrough' | 'notify'> & { context: HelpContext }) {
  const key = 'runops.v1.review-notes:' + context.workspace + ' / ' + context.environment
  const [notes, setNotes] = useState<string[]>(() => {
    if (context.mode !== 'showcase') return []
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
      return Array.isArray(raw) ? raw.filter((note): note is string => typeof note === 'string').slice(-20) : []
    } catch { return [] }
  })
  const [draft, setDraft] = useState('')
  const stops: Array<[string, HelpTourStop]> = [
    ['Agent Fleet', { route: { section: 'agents' } }],
    ['Observability · Token usage', { route: { section: 'observability' }, metric: 'token-usage' }],
    ['Runtime probe failures', { route: { section: 'investigations', record: context.mode === 'showcase' ? 'INV-042' : undefined } }],
    ['Connections · Amazon Quick', { route: { section: 'connections' }, integration: 'quick' }],
  ]
  if (context.mode === 'showcase') stops.splice(1, 0, ['RUNOPS Supervisor', { route: { section: 'agents', record: 'AG-002' } }])
  return <>
    <div className="help-sectionhead"><div><span className="eyebrow">RUNOPS V1.1.1</span><h3>Help, walkthroughs &amp; feedback</h3></div></div>
    <p className="help-copy">Help follows your workspace and selected record. External resources open in a new tab.</p>
    <div className="help-shortcuts"><span><kbd>Ctrl / ⌘ K</kbd>Search workspace</span><span><kbd>?</kbd>Contextual help</span><span><kbd>Esc</kbd>Close drawer</span></div>
    <section className="general-block"><h4>Explore contextual help</h4><p>Each stop opens learning resources for that context.</p>
      {stops.map(([name, stop], index) => <button className="help-tour-stop" type="button" onClick={() => tour(stop)} key={name}>
        <span>{index + 1}</span>{name}<Icon name="chev" size={14} /></button>)}</section>
    <section className="general-block"><h4>Governed operations walkthrough</h4><p>Inspect the test agent, request an investigation, review evidence, challenge enforcement, authorize, execute and verify. Reinstatement requires a new decision.</p>
      {context.mode === 'showcase' ? <Button icon="play" variant="sm" onClick={walkthrough}>Open demonstration journey</Button>
        : <ResourceLink title="Open the public demonstration" url="https://runops.mikegtech.com/demo/incident" />}</section>
    <section className="general-block"><h4>Build with RUNOPS</h4><ResourceLink title="Public RUNOPS repository" url={catalog.repository} />
      <ResourceLink title="RUNOPS architecture" url={catalog.references.architecture} /><ResourceLink title="Integration contract" url={catalog.references.contract} />
      <Button icon="document" variant="sm" onClick={downloadCatalog}>Download resource catalog</Button></section>
    <section className="general-block"><h4>Local feedback</h4><p>Notes stay {context.mode === 'showcase' ? 'in this browser and workspace' : 'in this signed-in session'}. No feedback is submitted to a remote service.</p>
      <form className="stack" onSubmit={event => {
        event.preventDefault()
        if (!draft.trim()) return
        const next = [...notes, draft.trim()].slice(-20)
        setNotes(next)
        setDraft('')
        if (context.mode === 'showcase') {
          try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* Session-only fallback. */ }
        }
        notify('Local review note saved.')
      }}><label htmlFor="review-note">Review note</label><textarea id="review-note" rows={3} maxLength={1200} required
        placeholder="What would improve this experience?" value={draft} onChange={event => setDraft(event.currentTarget.value)} />
        <Button type="submit">Save local review note</Button></form>
      {!!notes.length && <ul className="plainlist">{notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
    </section>
  </>
}
