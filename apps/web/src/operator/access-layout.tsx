import { useLayoutEffect, useState, type ReactNode } from 'react'
import { IconButton } from '../product/components'
import { Icon, ProductMark, type IconName } from '../product/icons'
import type { Theme } from '../product/routes'
import { readProductTheme, saveProductTheme } from '../product/theme'
import './access-layout.css'

export function OperatorAccessLayout({ icon, label, title, description, progress, footnote, children }: {
  icon: IconName; label: string; title: string; description: string; progress?: string; footnote?: string; children?: ReactNode
}) {
  const [theme, setTheme] = useState<Theme>('light')
  useLayoutEffect(() => {
    const saved = readProductTheme()
    document.documentElement.dataset.theme = saved
    setTheme(saved)
  }, [])

  function changeAppearance() {
    const next = theme === 'light' ? 'dark' : 'light'
    document.documentElement.dataset.theme = next
    saveProductTheme(next)
    setTheme(next)
  }

  return <div className="operator-auth">
    <header className="operator-auth-header">
      <a className="operator-auth-brand" href="/" aria-label="RUNOPS public showcase"><ProductMark />RUNOPS</a>
      <span className="operator-auth-caption">Operator workspace</span>
      <IconButton icon="sun" label={theme === 'light' ? 'Use dark appearance' : 'Use light appearance'} onClick={changeAppearance} />
    </header>
    <main className="operator-auth-main" aria-labelledby="operator-auth-title">
      <aside className="operator-auth-story" aria-labelledby="operator-auth-story-title">
        <div className="operator-auth-symbol"><ProductMark /></div>
        <span className="eyebrow">One workspace. Governed access.</span>
        <h2 id="operator-auth-story-title">The right evidence.<br />For the right operator.</h2>
        <p>Organization sign-in gets you to RUNOPS. Your workspace assignment determines what you can see.</p>
        <ul>
          <li><Icon name="user" size={17} />Your organization confirms your identity.</li>
          <li><Icon name="workspace" size={17} />RUNOPS checks your workspace and case.</li>
          <li><Icon name="book" size={17} />When available, Quick helps you read the evidence.</li>
        </ul>
        <p className="operator-auth-story-note">The public showcase stays available to everyone.</p>
      </aside>
      <section className="operator-auth-card">
        <div className="operator-auth-icon"><Icon name={icon} size={26} /></div>
        <span className="eyebrow">{label}</span>
        <h1 id="operator-auth-title">{title}</h1>
        <p>{description}</p>
        {progress && <div className="operator-auth-progress" role="status">
          <span className="operator-auth-spinner" aria-hidden="true" />{progress}
        </div>}
        {children && <div className="operator-auth-action">{children}</div>}
        {footnote && <p className="operator-auth-footnote">{footnote}</p>}
        {!progress && <a className="operator-auth-link" href="/">Return to public showcase</a>}
      </section>
    </main>
    <footer className="operator-auth-footer">RUNOPS <span>·</span> Operator workspace</footer>
  </div>
}
