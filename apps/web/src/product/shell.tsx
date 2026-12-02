import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { Box, Button, Facts, IconButton, ProductContext, SimulationLabel, type ProductActions } from './components'
import { Icon, ProductMark } from './icons'
import { destinationName, destinations, primaryDestinations, routePath, type ProductLocation, type ProductMode, type Theme } from './routes'

export interface AssistantContext {
  location: ProductLocation
  name: string
}

export interface AssistantContentProps {
  context: AssistantContext
  visible: boolean
  requestedPrompt?: { text: string; serial: number }
}

interface ShellProps {
  mode: ProductMode
  location: ProductLocation
  recordName?: string
  navigate(route: ProductLocation): void
  url(route: ProductLocation): string
  assistant(props: AssistantContentProps): ReactNode
  children: ReactNode
  name?: string
  signOut?: () => void
  paused?: boolean
  search?: (query: string) => { name: string; description: string; location: ProductLocation }[]
  theme?: Theme
  onTheme?: (value: Theme) => void
  workspace?: string
  environment?: string
  setWorkspace?: (value: string) => void
  setEnvironment?: (value: string) => void
  notifications?: { name: string; description: string; location: ProductLocation }[]
}

type DialogModel = { title: string; content: ReactNode; appearance?: 'account' }

function openNative(element: HTMLDialogElement | null) {
  if (element && !element.open) element.showModal()
}

export function ProductShell(props: ShellProps) {
  const { mode, location, recordName, navigate, url, assistant, children, signOut } = props
  const name = props.name ?? (mode === 'showcase' ? 'Morgan Ellis' : 'Operator')
  const initials = name.split(' ').map(part => part[0]).slice(0, 2).join('').toUpperCase()
  const workspace = props.workspace ?? 'Run team'
  const environment = props.environment ?? (mode === 'showcase' ? 'Production' : 'Operator workspace')
  const [localTheme, setLocalTheme] = useState<Theme>('light')
  const theme = props.theme ?? localTheme
  const [dialog, setDialog] = useState<DialogModel>()
  const [menuShown, setMenuShown] = useState(false)
  const [notificationRead, setNotificationRead] = useState(false)
  const [toast, setToast] = useState('')
  const [drawer, setDrawer] = useState<'closed' | 'open' | 'minimized'>('closed')
  const [expanded, setExpanded] = useState(false)
  const [assistantContext, setAssistantContext] = useState<AssistantContext>()
  const [requestedPrompt, setRequestedPrompt] = useState<AssistantContentProps['requestedPrompt']>()
  const dialogElement = useRef<HTMLDialogElement>(null)
  const drawerElement = useRef<HTMLDialogElement>(null)
  const dialogOpener = useRef<HTMLElement | null>(null)
  const drawerOpener = useRef<HTMLElement | null>(null)
  const assistantClose = useRef<HTMLButtonElement>(null)
  const workspaceElement = useRef<HTMLElement>(null)
  const requestedLocation = useRef<string>(undefined)
  const sequence = useRef(0)

  useEffect(() => {
    if (props.theme) return
    try {
      if (localStorage.getItem('runops.product.theme') === 'dark') setLocalTheme('dark')
    } catch { /* Preferences are optional. */ }
  }, [props.theme])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  useEffect(() => {
    if (!toast) return
    const timeout = setTimeout(() => setToast(''), 3500)
    return () => clearTimeout(timeout)
  }, [toast])

  function setTheme(next: Theme) {
    if (props.onTheme) props.onTheme(next)
    else {
      setLocalTheme(next)
      try { localStorage.setItem('runops.product.theme', next) } catch { /* Use this session's preference. */ }
    }
  }

  function closeDialog() {
    dialogElement.current?.close()
    setDialog(undefined)
    setMenuShown(false)
    dialogOpener.current?.focus({ preventScroll: true })
  }

  function showDialog(title: string, content: ReactNode, appearance?: DialogModel['appearance']) {
    if (!dialogElement.current?.open && document.activeElement instanceof HTMLElement) dialogOpener.current = document.activeElement
    setDialog({ title, content, appearance })
  }

  useEffect(() => {
    if (dialog) openNative(dialogElement.current)
  }, [dialog])

  function closeAssistant(minimize = false) {
    drawerElement.current?.close()
    setDrawer(minimize ? 'minimized' : 'closed')
    const opener = drawerOpener.current?.isConnected ? drawerOpener.current : workspaceElement.current
    opener?.focus({ preventScroll: true })
  }

  function ask(prompt?: string, resume = false) {
    if (!resume && !drawerElement.current?.open && document.activeElement instanceof HTMLElement) drawerOpener.current = document.activeElement
    if (dialogElement.current?.open) closeDialog()
    if (!resume || !assistantContext) {
      setAssistantContext({ location, name: recordName ?? destinationName(location.section) })
      setRequestedPrompt(undefined)
    }
    if (prompt) setRequestedPrompt({ text: prompt, serial: ++sequence.current })
    setDrawer('open')
  }

  useEffect(() => {
    if (drawer !== 'open') return
    openNative(drawerElement.current)
    assistantClose.current?.focus({ preventScroll: true })
    const viewport = window.visualViewport
    if (!viewport) return
    const syncViewport = () => {
      drawerElement.current?.style.setProperty('--visual-height', Math.round(viewport.height) + 'px')
      drawerElement.current?.style.setProperty('--visual-top', Math.round(viewport.offsetTop) + 'px')
    }
    syncViewport()
    viewport.addEventListener('resize', syncViewport)
    viewport.addEventListener('scroll', syncViewport)
    return () => {
      viewport.removeEventListener('resize', syncViewport)
      viewport.removeEventListener('scroll', syncViewport)
    }
  }, [drawer])

  function go(target: ProductLocation) {
    if (target.section === 'assistant') {
      ask()
      return
    }
    if (dialogElement.current?.open) closeDialog()
    if (drawerElement.current?.open) closeAssistant()
    const path = routePath(target)
    if (path === routePath(location)) workspaceElement.current?.focus({ preventScroll: true })
    else requestedLocation.current = path
    navigate(target)
  }

  useEffect(() => {
    if (requestedLocation.current !== routePath(location)) return
    requestedLocation.current = undefined
    workspaceElement.current?.focus({ preventScroll: true })
  }, [location.section, location.record])

  useEffect(() => {
    if (!props.paused && location.section === 'assistant' && drawer === 'closed') ask()
    // Open once for a direct Assistant route.
  }, [location.section])

  useEffect(() => {
    const onSearch = (event: KeyboardEvent) => {
      if (!props.paused && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && drawer !== 'open') {
        event.preventDefault()
        showDialog('Search workspace', <SearchResults search={props.search} go={go} />)
      }
    }
    window.addEventListener('keydown', onSearch)
    return () => window.removeEventListener('keydown', onSearch)
  }, [drawer, props.search, props.paused, location])

  const actions: ProductActions = { mode, location, workspace, environment, theme, setTheme, go, url, ask, dialog: showDialog, dismiss: closeDialog, notify: setToast }
  const appearance = () => showDialog('Appearance', <div className="menulist">
    {(['light', 'dark'] as const).map(value => <button key={value} type="button" aria-pressed={value === theme}
      onClick={() => { setTheme(value); closeDialog() }}><Icon name="sun" size={16} />{value === 'light' ? 'Light' : 'Dark'}</button>)}
  </div>)
  const profile = () => showDialog('My profile', <Facts values={[
    ['Operator', name], ['Workspace', workspace], ['Role', mode === 'showcase' ? 'Run team operator · Fictional' : 'Authorized operator'],
    ['Team', mode === 'showcase' ? 'Platform Reliability' : 'Scoped RUNOPS access'],
  ]} />)
  const manage = () => showDialog('Manage account', <>
    <Facts values={[[ 'Operator', name ], ['Workspace', workspace], ['Session', mode === 'showcase' ? 'Local synthetic session' : 'Private operator session']]} />
    <div className="actions"><Button onClick={switchWorkspace}>Switch workspace</Button><Button onClick={appearance}>Appearance</Button></div>
  </>)
  const help = () => showDialog('Help and feedback', <HelpNotes demo={mode === 'showcase'} scope={workspace + ' / ' + environment}
    showSettings={() => go({ section: 'settings' })} />)
  const endSession = () => {
    if (mode === 'operator') {
      closeDialog()
      signOut?.()
      return
    }
    showDialog('Sign out of demo session?', <><p>Your synthetic records stay on this device.</p>
      <div className="actions"><Button variant="primary" onClick={() => { closeDialog(); signOut?.() }}>Sign out</Button>
        <Button onClick={closeDialog}>Cancel</Button></div></>)
  }
  const account = () => showDialog('Operator account', <>
    <div className="account-summary"><span className="avatar">{initials}</span><div><strong>{name}</strong><p>{mode === 'showcase' ? 'Platform Reliability' : 'Authorized RUNOPS workspace'}</p></div></div>
    <div className="menulist">
      <button type="button" onClick={profile}><Icon name="user" size={16} />My profile</button>
      <button type="button" onClick={manage}><Icon name="settings" size={16} />Manage account</button>
      <button type="button" onClick={switchWorkspace}><Icon name="workspace" size={16} />Switch workspace</button>
      <button type="button" onClick={() => go({ section: 'connections' })}><Icon name="connect" size={16} />Connections</button>
      <button type="button" onClick={appearance}><Icon name="sun" size={16} />Appearance</button>
      <button type="button" onClick={() => { setTheme(theme === 'light' ? 'dark' : 'light'); closeDialog() }}><Icon name="sun" size={16} />{theme === 'light' ? 'Dark' : 'Light'} appearance</button>
      <button type="button" onClick={help}><Icon name="help" size={16} />Help and feedback</button>
      {signOut && <button type="button" onClick={endSession}><Icon name="logout" size={16} />Sign out</button>}
    </div>
  </>, 'account')

  const choose = (kind: 'Workspace' | 'Environment', values: string[], selected: string, change?: (value: string) => void) =>
    showDialog(kind, <div className="menulist">{values.map(value => <button key={value} type="button" aria-pressed={value === selected}
      onClick={() => { closeDialog(); if (value !== selected && change) { change(value); go({ section: 'overview' }) } }}>
      <Icon name={value === selected ? 'check' : 'workspace'} size={16} />{value}</button>)}</div>)
  function switchWorkspace() {
    choose('Workspace', mode === 'showcase' ? ['Run team', 'Reliability lab'] : [workspace], workspace, props.setWorkspace)
  }

  function more() {
    setMenuShown(true)
    showDialog('Workspaces', <div className="menuwrap">
      {destinations.filter(([key]) => !['overview', 'agents', 'investigations', 'assistant'].includes(key)).map(([key, label, symbol]) =>
        <Button key={key} icon={symbol} onClick={() => go({ section: key })}>{label}</Button>)}
      {mode === 'showcase' && <a className="btn showcase-incident-entry" href="/demo/incident" data-showcase-incident-link>
        <Icon name="investigate" size={17} />Incident demonstration
      </a>}
      <Button icon="user" onClick={account}>Account</Button>
    </div>)
  }

  const mobile = [['overview', 'Overview', 'overview'], ['agents', 'Agents', 'agents'],
    ['assistant', 'Assistant', 'assistant'], ['investigations', 'Investigations', 'investigate']] as const
  const avatar = (className: string) => <button type="button" className={className} onClick={account} aria-label="Operator account menu">
    <span className="avatar">{initials}</span>
  </button>

  return <ProductContext.Provider value={actions}>
    <a className="skip" href="#workspace" onClick={event => {
      event.preventDefault()
      document.getElementById('workspace')?.focus()
    }}>Skip to workspace</a>
    <nav id="rail" aria-label="Workspace navigation" hidden={props.paused}>
      <button type="button" className="brandmark" aria-label="RUNOPS overview" onClick={() => go({ section: 'overview' })}><ProductMark /></button>
      <div className="railnav">
        {primaryDestinations.map(([key, label, symbol], index) => <Fragment key={key}>
          {(index === 5 || index === 9) && <div className="railsep" />}
          <button type="button" className={`railbtn${location.section === key ? ' active' : ''}`} aria-label={label}
            aria-current={location.section === key ? 'page' : undefined} onClick={() => go({ section: key })}>
            <Icon name={symbol} /><span className="tip">{label}</span>
          </button>
        </Fragment>)}
      </div>
      <div className="railbottom">
        <button type="button" className={`railbtn${location.section === 'settings' ? ' active' : ''}`} aria-label="Settings" onClick={() => go({ section: 'settings' })}>
          <Icon name="settings" /><span className="tip">Settings</span>
        </button>
        {avatar('railbtn')}
      </div>
    </nav>
    <div id="shell">
      <header id="topbar">
        <button type="button" className="wordmark" onClick={() => go({ section: 'overview' })} aria-label="RUNOPS overview">RUNOPS</button>
        {props.paused ? <SimulationLabel /> : <>
        <span className="topdiv workspace-divider" />
        <button type="button" className="workspacebtn" onClick={switchWorkspace}>
          <Icon name="workspace" size={16} />{workspace}<Icon name="down" size={12} />
        </button>
        <button type="button" className="env" aria-label={`Environment: ${environment}`}
          onClick={() => choose('Environment', mode === 'showcase' ? ['Production', 'Staging', 'Development'] : [environment], environment, props.setEnvironment)}>
          <i className="dot" /><span className="desktop-env">{environment}</span>
          <span className="mobile-env">{mode === 'showcase' ? `Demo · ${({ Production: 'Prod', Development: 'Dev' } as Record<string, string>)[environment] ?? environment}` : 'Operator'}</span>
          <Icon name="down" size={11} />
        </button>
        <div className="top-actions">
          <button className="topsearch" type="button" aria-label="Search workspace" onClick={() => showDialog('Search workspace', <SearchResults search={props.search} go={go} />)}>
            <Icon name="search" size={17} /><span>Search workspace</span><kbd className="key">Ctrl K</kbd>
          </button>
          <span className="topdiv desktophint" />
          <IconButton icon="bell" label="Notifications" className={!notificationRead && props.notifications?.length ? 'unread-notifications' : ''} onClick={() => {
            setNotificationRead(true)
            showDialog('Notifications', props.notifications?.length ? <div className="menulist">
              {props.notifications.map(item => <button key={item.name} type="button" onClick={() => go(item.location)}>
                <Icon name="bell" size={16} /><span><strong>{item.name}</strong><small>{item.description}</small></span>
              </button>)}
            </div> : <p>No new notifications.</p>)
          }} />
          <IconButton icon="assistant" label="Open RUNOPS Assistant" className="topassistant" onClick={() => ask()} />
          {avatar('mobonly topbar-avatar')}
        </div>
        </>}
      </header>
      <main id="workspace" tabIndex={-1} ref={workspaceElement}>{children}</main>
      <footer id="foot"><span>RUNOPS <span className="mono">V1.0</span>
        <span className="foot-tag"> · One workspace. Every agent. Governed operations.</span></span>
        <span>{mode === 'showcase' ? 'Synthetic demonstration data · Offline simulation' : 'Read-only operations'}</span>
      </footer>
    </div>
    <nav id="mobile" aria-label="Mobile navigation" hidden={props.paused}>
      {mobile.map(([key, label, symbol]) => <button key={key} type="button" onClick={() => go({ section: key })}
        className={location.section === key ? 'active' : undefined} aria-current={location.section === key ? 'page' : undefined}>
        <Icon name={symbol} /><span>{label}</span>
      </button>)}
      <button type="button" data-showcase-menu={mode === 'showcase' ? '' : undefined} aria-expanded={menuShown}
        aria-haspopup="dialog" className={mobile.some(([key]) => key === location.section) ? undefined : 'active'} onClick={more}>
        <Icon name="more" /><span>More</span>
      </button>
    </nav>
    <dialog id="overlay" className={dialog?.appearance} ref={dialogElement} aria-labelledby="modal-title"
      onCancel={event => { event.preventDefault(); closeDialog() }} onClick={event => { if (event.target === event.currentTarget) closeDialog() }}>
      {dialog && <><header className="modalhead"><h2 id="modal-title">{dialog.title}</h2>
        <IconButton icon="close" label="Close dialog" onClick={closeDialog} /></header><div className="modalbody">{dialog.content}</div></>}
    </dialog>
    <dialog id="assistant" className={expanded ? 'expanded' : undefined} ref={drawerElement}
      aria-labelledby="assistant-title" data-showcase-assistant={mode === 'showcase' ? '' : undefined}
      onCancel={event => { event.preventDefault(); closeAssistant() }}
      onClick={event => {
        if (event.target !== event.currentTarget) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) closeAssistant()
      }}>
      <header className="chathead"><Box icon="assistant" /><div><h2 id="assistant-title">RUNOPS Assistant</h2>
        <small>{mode === 'showcase' ? 'Amazon Quick simulation' : 'Powered by Amazon Quick'}</small></div>
        <div className="actions">
          <IconButton icon="min" label="Minimize assistant" onClick={() => closeAssistant(true)} />
          <IconButton icon="expand" label={expanded ? 'Collapse expanded drawer' : 'Expand drawer'} className="expandbtn"
            aria-pressed={expanded} onClick={() => setExpanded(previous => !previous)} />
          <button type="button" ref={assistantClose} className="iconbtn" aria-label="Close assistant" title="Close assistant"
            data-showcase-assistant-close={mode === 'showcase' ? '' : undefined} onClick={() => closeAssistant()}>
            <Icon name="close" size={18} />
          </button>
        </div>
      </header>
      {assistantContext && <>
        <div className="chatcontext"><Icon name="layers" size={14} /><span>Context</span><b>{assistantContext.name}</b>
          <span className="mono">{mode === 'showcase' ? 'SIMULATED' : 'OPERATOR'}</span></div>
        {assistant({ context: assistantContext, visible: drawer === 'open', requestedPrompt })}
      </>}
    </dialog>
    <button id="resume-chat" type="button" hidden={drawer !== 'minimized'} onClick={() => ask(undefined, true)} aria-label="Resume assistant conversation">
      <Icon name="assistant" size={16} /> Resume assistant
    </button>
    <div id="toast" className={toast ? 'show' : undefined} role="status" aria-live="polite">{toast}</div>
  </ProductContext.Provider>
}

function HelpNotes({ demo, scope, showSettings }: { demo: boolean; scope: string; showSettings(): void }) {
  const key = 'runops.v1.review-notes:' + scope
  const [notes, setNotes] = useState<string[]>(() => {
    if (!demo) return []
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
      if (Array.isArray(saved)) return saved.filter((note): note is string => typeof note === 'string').slice(0, 20)
    } catch { /* The user can still keep notes during this session. */ }
    return []
  })
  const [draft, setDraft] = useState('')
  return <div className="stack">
    <p>Use the activity bar or mobile navigation to change workspaces. Press Ctrl/⌘ K for search and Escape to close a dialog.</p>
    {demo && <><div className="actions"><Button icon="play" onClick={showSettings}>Open demonstration journey</Button></div>
      <form className="stack" onSubmit={event => {
        event.preventDefault()
        if (!draft.trim()) return
        const next = [...notes, draft.trim()].slice(-20)
        setNotes(next)
        setDraft('')
        try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* Session-only notes. */ }
      }}><label htmlFor="review-note">Local review note</label><textarea id="review-note" rows={3} maxLength={1200} required
        placeholder="Add a local review note…" value={draft} onChange={event => setDraft(event.currentTarget.value)} />
        <Button type="submit">Save local review note</Button>
      </form>
      {!!notes.length && <ul className="plainlist">{notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
    </>}
  </div>
}

function SearchResults({ search, go }: { search: ShellProps['search']; go: (location: ProductLocation) => void }) {
  const [query, setQuery] = useState('')
  const matches = query.trim() ? search?.(query.trim()) ?? [] : []
  return <><label className="visually-hidden" htmlFor="product-search">Search records</label>
    <input className="overlay-search" id="product-search" placeholder="Search agents, records or workspaces…" value={query}
      onChange={event => setQuery(event.currentTarget.value)} />
    <div className="menulist">
      {matches.map(item => <button type="button" key={item.location.section + (item.location.record ?? '')} onClick={() => go(item.location)}>
        <Icon name="search" size={16} /><span><strong>{item.name}</strong><small>{item.description}</small></span></button>)}
      {query.trim() && !matches.length && <p>No matching records.</p>}
    </div></>
}
