import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { Box, Button, Facts, IconButton, ProductContext, SimulationLabel, useProduct, type ProductActions } from './components'
import { Icon, ProductMark } from './icons'
import { HelpDrawer, type HelpSelection, type HelpTourStop } from './help/drawer'
import { contextLabel, threadKey, type ContextFocus, type HelpContext, type ObservabilityMetric, type Subsection } from './help/context'
import type { IntegrationId } from './help/catalog'
import type { Qualification } from './help/qualification'
import { destinationName, destinations, primaryDestinations, routePath, type ProductLocation, type ProductMode, type Theme } from './routes'

export interface AssistantContentProps {
  context: HelpContext
  visible: boolean
  requestedPrompt?: { text: string; serial: number; scope: string }
}

interface ShellProps {
  mode: ProductMode
  location: ProductLocation
  recordName?: string
  screenContext?: Pick<HelpContext, 'record' | 'agent' | 'application'>
  projectionKey?: string
  qualifications?: Qualification[]
  navigate(route: ProductLocation): void
  url(route: ProductLocation): string
  assistant(props: AssistantContentProps): ReactNode
  children: ReactNode
  name?: string
  signOut?: () => void
  paused?: boolean
  incidentHref?: string
  demonstrationJourney?: ReactNode
  search?: (query: string) => { name: string; description: string; location: ProductLocation }[]
  theme?: Theme
  onTheme?: (value: Theme) => void
  workspace?: string
  environment?: string
  setWorkspace?: (value: string) => void
  setEnvironment?: (value: string) => void
  notifications?: { name: string; description: string; location: ProductLocation }[]
}

type DialogModel = { title: string; content: ReactNode; path: string; projectionKey?: string; focus?: ContextFocus; appearance?: 'account' }
type DrawerFocus = { key: string; focus?: ContextFocus }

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
  const [storedDialog, setDialog] = useState<DialogModel>()
  const [menuShown, setMenuShown] = useState(false)
  const [notificationRead, setNotificationRead] = useState(false)
  const [toast, setToast] = useState('')
  const [drawer, setDrawer] = useState<'closed' | 'open' | 'minimized'>('closed')
  const [expanded, setExpanded] = useState(false)
  const [assistantFocus, setAssistantFocus] = useState<DrawerFocus>()
  const [requestedPrompt, setRequestedPrompt] = useState<AssistantContentProps['requestedPrompt']>()
  const [helpStatus, setHelpStatus] = useState<'closed' | 'open' | 'minimized'>('closed')
  const [helpFocus, setHelpFocus] = useState<DrawerFocus>()
  const [subselection, setSubselection] = useState<{ path: string; subsection?: Subsection }>()
  const [savedHelpSelection, setHelpSelection] = useState<HelpSelection>({ tab: 'resources' })
  const [helpMetric, setHelpMetric] = useState<ObservabilityMetric>('execution-success')
  const helpElement = useRef<HTMLDialogElement>(null)
  const helpButton = useRef<HTMLButtonElement>(null)
  const helpOpener = useRef<HTMLElement | null>(null)
  const helpFromAssistant = useRef(false)
  const helpReturnDialog = useRef<DialogModel>(undefined)
  const tourTarget = useRef<HelpTourStop>(undefined)
  const dialogElement = useRef<HTMLDialogElement>(null)
  const drawerElement = useRef<HTMLDialogElement>(null)
  const dialogOpener = useRef<HTMLElement | null>(null)
  const drawerOpener = useRef<HTMLElement | null>(null)
  const assistantClose = useRef<HTMLButtonElement>(null)
  const workspaceElement = useRef<HTMLElement>(null)
  const requestedLocation = useRef<string>(undefined)
  const sequence = useRef(0)

  const path = routePath(location)
  const defaultSubsection = mode === 'showcase' && props.screenContext?.record?.kind === 'agent' ? 'agent-operations' : undefined
  const subsection = subselection?.path === path ? subselection.subsection ?? defaultSubsection : defaultSubsection
  const setSubsection = (value?: Subsection) => setSubselection({ path, subsection: value })
  const screen: HelpContext = { mode, workspace, environment, location, recordName, ...props.screenContext,
    subsection, metric: location.section === 'observability' ? helpMetric : undefined }
  const viewKey = (context: HelpContext) => JSON.stringify([threadKey(context), props.projectionKey])
  const screenKey = viewKey(screen)
  function currentDialog(candidate?: DialogModel) {
    return candidate?.path === path && (!candidate.focus?.evidence || candidate.projectionKey === props.projectionKey)
      ? candidate : undefined
  }
  const dialog = currentDialog(storedDialog)
  const overlayFocus = dialog?.focus
  const helpMatches = helpFocus?.key === screenKey
  const helpContext = { ...screen, ...(helpMatches ? helpFocus.focus : undefined) }
  const helpSelection: HelpSelection = helpMatches ? savedHelpSelection : { tab: 'resources' }
  function selectHelp(selection: HelpSelection) {
    if (!helpMatches) setHelpFocus({ key: screenKey })
    setHelpSelection(selection)
  }
  const assistantScope = assistantFocus?.key === screenKey ? assistantFocus.focus : undefined
  const assistantContext = { ...screen, ...assistantScope }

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

  function showDialog(title: string, content: ReactNode, focus?: ContextFocus, appearance?: DialogModel['appearance']) {
    if (!dialogElement.current?.open && document.activeElement instanceof HTMLElement) dialogOpener.current = document.activeElement
    setDialog({ title, content, path, projectionKey: props.projectionKey, focus, appearance })
  }

  useEffect(() => {
    if (storedDialog && !dialog) {
      closeDialog()
      return
    }
    if (dialog) openNative(dialogElement.current)
  }, [storedDialog, dialog])

  useEffect(() => {
    if (!currentDialog(helpReturnDialog.current)) helpReturnDialog.current = undefined
  }, [path, props.projectionKey])

  useEffect(() => {
    if (props.projectionKey === undefined) return
    setHelpFocus(previous => previous && previous.key !== screenKey ? { key: screenKey } : previous)
    setAssistantFocus(previous => previous && previous.key !== screenKey ? { key: screenKey } : previous)
    if (!helpMatches) setHelpSelection({ tab: 'resources' })
  }, [props.projectionKey])

  function closeAssistant(minimize = false) {
    drawerElement.current?.close()
    setDrawer(minimize ? 'minimized' : 'closed')
    const opener = drawerOpener.current?.isConnected ? drawerOpener.current : workspaceElement.current
    opener?.focus({ preventScroll: true })
  }

  function ask(prompt?: string, resume = false) {
    if (helpElement.current?.open) closeHelp(true, false)
    if (!resume && !drawerElement.current?.open && document.activeElement instanceof HTMLElement) drawerOpener.current = document.activeElement
    const focus = resume ? assistantScope : overlayFocus
    if (dialogElement.current?.open) closeDialog()
    setAssistantFocus({ key: screenKey, focus })
    setRequestedPrompt(prompt ? { text: prompt, serial: ++sequence.current, scope: threadKey({ ...screen, ...focus }) } : undefined)
    setDrawer('open')
  }

  function openHelp(options?: { integration?: IntegrationId; general?: boolean; fromAssistant?: boolean; resume?: boolean; metric?: ObservabilityMetric; knowledge?: boolean }) {
    if (props.paused) return
    const fromAssistant = options?.fromAssistant && assistantFocus
    const focus = { ...(fromAssistant ? assistantScope : overlayFocus), ...(options?.integration ? { integration: options.integration } : {}) }
    const context = options?.metric && location.section === 'observability' ? { ...screen, metric: options.metric } : screen
    const previous = { ...helpContext, integration: helpSelection.service ?? helpContext.integration }
    const returning = fromAssistant && helpStatus === 'minimized' && threadKey(previous) === threadKey({ ...context, ...focus })
    const resume = helpMatches && (options?.resume || returning)
    if (!resume) {
      helpOpener.current = dialogElement.current?.open ? dialogOpener.current : document.activeElement instanceof HTMLElement ? document.activeElement : null
      helpReturnDialog.current = overlayFocus && dialogElement.current?.open ? dialog : undefined
      setHelpFocus({ key: viewKey(context), focus })
      setHelpSelection({ tab: options?.general ? 'general' : options?.knowledge ? 'knowledge' : 'resources', service: focus.integration })
    } else if (options?.knowledge) setHelpSelection({ ...helpSelection, tab: 'knowledge' })
    if (dialogElement.current?.open) closeDialog()
    if (drawerElement.current?.open) {
      drawerElement.current.close()
      setDrawer('minimized')
      setRequestedPrompt(undefined)
    }
    setHelpStatus('open')
  }

  function closeHelp(minimize = false, restore = true) {
    helpElement.current?.close()
    setHelpStatus(minimize ? 'minimized' : 'closed')
    if (!restore) return
    const returnDialog = currentDialog(helpReturnDialog.current)
    if (!minimize && helpMatches && returnDialog) {
      setDialog(returnDialog)
      helpReturnDialog.current = undefined
      return
    }
    const opener = helpOpener.current
    const focus = opener?.isConnected && opener.getClientRects().length ? opener
      : helpButton.current?.getClientRects().length ? helpButton.current : workspaceElement.current
    focus?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (helpStatus !== 'open') return
    openNative(helpElement.current)
    helpElement.current?.querySelector<HTMLButtonElement>('[aria-label="Close Help"]')?.focus({ preventScroll: true })
  }, [helpStatus])

  function operationalFromHelp() {
    closeHelp(true, false)
    setRequestedPrompt(undefined)
    if (!assistantFocus || threadKey(assistantContext) !== threadKey(helpContext)) drawerOpener.current = helpOpener.current
    const focus = { ...(helpMatches ? helpFocus.focus : undefined), integration: helpSelection.service ?? helpContext.integration }
    setAssistantFocus({ key: screenKey, focus })
    setDrawer('open')
  }

  function tour(stop: HelpTourStop) {
    if (stop.metric) setHelpMetric(stop.metric)
    if (routePath(stop.route) === path) {
      const next = stop.metric ? { ...screen, metric: stop.metric } : screen
      setHelpFocus({ key: viewKey(next), focus: { integration: stop.integration } })
      setHelpSelection({ tab: 'resources', service: stop.integration })
      return
    }
    tourTarget.current = stop
    closeHelp(false, false)
    go(stop.route)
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
    if (helpElement.current?.open) closeHelp(false, false)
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
    setSubselection(previous => previous?.path === path ? previous : undefined)
    const stop = tourTarget.current
    if (stop && routePath(stop.route) === path) {
      tourTarget.current = undefined
      openHelp({ integration: stop.integration, metric: stop.metric })
    }
  }, [path])

  useEffect(() => {
    if (requestedPrompt && requestedPrompt.scope !== threadKey(assistantContext)) setRequestedPrompt(undefined)
  }, [screenKey])

  useEffect(() => {
    if (!props.paused && location.section === 'assistant' && drawer === 'closed') ask()
    // Open once for a direct Assistant route.
  }, [location.section])

  useEffect(() => {
    const onSearch = (event: KeyboardEvent) => {
      const editable = event.target instanceof HTMLElement && (event.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName))
      if (!props.paused && event.key === '?' && !editable && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        if (!helpElement.current?.open) openHelp({ fromAssistant: Boolean(drawerElement.current?.open) })
        return
      }
      if (!props.paused && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && drawer !== 'open' && helpStatus !== 'open') {
        event.preventDefault()
        showDialog('Search workspace', <SearchResults search={props.search} go={go} />)
      }
    }
    window.addEventListener('keydown', onSearch)
    return () => window.removeEventListener('keydown', onSearch)
  }, [drawer, helpStatus, helpFocus, savedHelpSelection, assistantFocus, screenKey, props.search, props.paused, dialog])

  const appearance = () => showDialog('Appearance', <AppearanceOptions />, { subsection: 'appearance' })
  const actions: ProductActions = { mode, location, workspace, environment, theme, setTheme, go, url, ask, openHelp,
    subsection, setSubsection, showAppearance: appearance, helpMetric, setHelpMetric,
    qualifications: props.qualifications ?? [], dialog: showDialog, dismiss: closeDialog, notify: setToast }
  const profile = () => showDialog('My profile', <Facts values={[
    ['Operator', name], ['Workspace', workspace], ['Role', mode === 'showcase' ? 'Run team operator · Fictional' : 'Authorized operator'],
    ['Team', mode === 'showcase' ? 'Platform Reliability' : 'Scoped RUNOPS access'],
  ]} />)
  const manage = () => showDialog('Manage account', <>
    <Facts values={[[ 'Operator', name ], ['Workspace', workspace], ['Session', mode === 'showcase' ? 'Local synthetic session' : 'Private operator session']]} />
    <div className="actions"><Button onClick={switchWorkspace}>Switch workspace</Button><Button onClick={appearance}>Appearance</Button></div>
  </>)
  const help = () => openHelp({ general: true })
  const endSession = () => {
    if (mode === 'operator') {
      closeDialog()
      signOut?.()
      return
    }
    showDialog('Sign out of demo session?', <><p>Demo preferences and simulated records survive when you reopen the saved demo URL. Free-text drafts clear on reload.</p>
      <div className="actions"><Button variant="primary" onClick={() => { closeDialog(); signOut?.() }}>Sign out</Button>
        <Button onClick={closeDialog}>Cancel</Button></div></>)
  }
  const account = () => showDialog('Operator account', <>
    <div className="account-summary"><span className="avatar">{initials}</span><div><strong>{name}</strong><p>{mode === 'showcase' ? 'Synthetic demo user · Platform Reliability' : 'Authorized RUNOPS workspace'}</p></div></div>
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
  </>, undefined, 'account')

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
      {mode === 'showcase' && props.incidentHref && <a className="btn showcase-incident-entry" href={props.incidentHref} data-showcase-incident-link>
        <Icon name="investigate" size={17} />Incident demonstration
      </a>}
      <Button icon="user" onClick={account}>Account</Button>
      <Button icon="help" onClick={() => openHelp()}>Help &amp; Resources</Button>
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
          <button type="button" ref={helpButton} className="iconbtn tophelp" title="Help & Resources" aria-keyshortcuts="?"
            aria-label="Help & Resources" onClick={() => openHelp()}><Icon name="help" size={18} /></button>
          {avatar('mobonly topbar-avatar')}
        </div>
        </>}
      </header>
      <main id="workspace" tabIndex={-1} ref={workspaceElement}>{children}</main>
      <footer id="foot"><span>RUNOPS <span className="mono">V1.1</span>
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
        <IconButton icon="close" label="Close dialog" onClick={closeDialog} /></header><div className="modalbody">{dialog.content}
          {(dialog.focus?.evidence || dialog.focus?.capability) && <Button variant="sm" icon="help" onClick={() => openHelp()}>Help with this record</Button>}
        </div></>}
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
      {assistantFocus && <>
        <div className="chatcontext"><Icon name="layers" size={14} /><span>Context</span><b>{contextLabel(assistantContext)}</b>
          <span className="mono">{mode === 'showcase' ? 'SIMULATED' : 'OPERATOR'}</span></div>
        {assistant({ context: assistantContext, visible: drawer === 'open', requestedPrompt: requestedPrompt?.scope === threadKey(assistantContext) ? requestedPrompt : undefined })}
        <button type="button" className="chat-help-link" onClick={() => openHelp({ fromAssistant: true })}>
          <Icon name="help" size={15} />Help &amp; AWS resources<Icon name="chev" size={14} /></button>
      </>}
    </dialog>
    <button id="resume-chat" type="button" hidden={drawer !== 'minimized' || helpStatus !== 'closed'} onClick={() => ask(undefined, true)} aria-label="Resume assistant conversation">
      <Icon name="assistant" size={16} /> Resume assistant
    </button>
    <HelpDrawer element={helpElement} context={helpFocus ? helpContext : undefined} selection={helpSelection} select={selectHelp} visible={helpStatus === 'open'}
      close={closeHelp} operational={operationalFromHelp} browse={() => go({ section: 'connections' })} tour={tour} notify={setToast} extraQualifications={props.qualifications ?? []}
      walkthrough={() => {
        const opener = helpOpener.current
        closeHelp(false, false)
        showDialog('Demonstration journey', props.demonstrationJourney)
        dialogOpener.current = opener
      }} />
    <button id="resume-help" type="button" hidden={helpStatus !== 'minimized' || drawer === 'open'} onClick={() => openHelp({ resume: true })}>
      <Icon name="help" size={16} />Resume Help
    </button>
    <div id="toast" className={toast ? 'show' : undefined} role="status" aria-live="polite">{toast}</div>
  </ProductContext.Provider>
}

function AppearanceOptions() {
  const { theme, setTheme, dismiss, openHelp } = useProduct()
  return <div className="menulist">
    {(['light', 'dark'] as const).map(value => <button key={value} type="button" aria-pressed={value === theme}
      onClick={() => { setTheme(value); dismiss() }}><Icon name="sun" size={16} />{value === 'light' ? 'Light' : 'Dark'}</button>)}
    <button type="button" onClick={() => openHelp()}><Icon name="help" size={16} />Help with appearance</button>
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
