import { translate, useLanguage } from '../i18n/language'
import { useState } from 'react'
import { FormDrawer } from './FormDrawer'
import { NavLink, useNavigate } from 'react-router'
import { LanguageSelector } from './LanguageSelector'
import { ThemeSelector } from './ThemeSelector'
import { useAuth } from '../auth/useAuth'
import { endDemoSession, isDemoMode } from '../api/demoApi'
import { DemoSessionNotice } from './DemoSessionNotice'

interface AppHeaderProps {
  title: string
  description: string
}

const destinations = [
  { to: '/dashboard', label: "Dashboard", icon: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z' },
  { to: '/projects', label: "Projects", icon: 'M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v11H3z' },
  { to: '/tasks', label: "Tasks", icon: 'M9 5h12 M9 12h12 M9 19h12 M3 5l1 1 2-2 M3 12l1 1 2-2 M3 19l1 1 2-2' },
  { to: '/calendar', label: "Calendar", icon: 'M3 5h18v16H3z M3 10h18 M7 3v4 M17 3v4' },
]

export function AppHeader({ title, description }: AppHeaderProps) {
  useLanguage()
  const { session, signOut } = useAuth()
  const navigate = useNavigate()
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('devflow.sidebar.collapsed') === 'true' } catch { return false }
  })
  const [preferencesOpen, setPreferencesOpen] = useState(false)
  const [ending, setEnding] = useState(false)
  const [endError, setEndError] = useState(false)
  const demo = isDemoMode()
  function toggleSidebar() {
    const next = !collapsed
    setCollapsed(next)
    try { localStorage.setItem('devflow.sidebar.collapsed', String(next)) } catch { /* session only */ }
  }

  async function handleSignOut() {
    if (!session || ending) return
    if (demo) {
      setEnding(true)
      setEndError(false)
      try {
        await endDemoSession(session)
      } catch {
        setEndError(true)
        setEnding(false)
        return
      }
    }
    signOut()
    navigate('/login', { replace: true })
  }

  if (!session) return null

  const exitLabel = translate(demo ? (ending ? "Ending demo..." : "End demo") : "Sign out")

  const { collaborator } = session
  const initials = collaborator.name.trim().split(/\s+/).slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase()).join('')

  return (
    <header className="app-header workspace-header">
      <div className={`workspace-topbar workspace-sidebar${collapsed ? " workspace-sidebar--collapsed" : ""}`}>
        <NavLink to="/dashboard" end className="workspace-brand" aria-label={translate("DevFlow Hub home")}>
          <span className="workspace-brand-mark" aria-hidden="true">D</span>
          <span className="workspace-brand-name">DevFlow<span className="workspace-brand-muted"> Hub</span></span>
        </NavLink>
        <button type="button" className="sidebar-toggle secondary-button" aria-expanded={!collapsed} aria-label={translate(collapsed ? "Expand sidebar" : "Collapse sidebar")} title={translate(collapsed ? "Expand sidebar" : "Collapse sidebar")} onClick={toggleSidebar}>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16 M15 9l-3 3 3 3"/></svg><span>{translate(collapsed ? "Expand sidebar" : "Collapse sidebar")}</span>
        </button>
        <p className="sidebar-section-label">{translate("Workspace")}</p>
        <nav className="app-nav" aria-label={translate("Main navigation")}>
          {destinations.map(({ to, label, icon }) => (
            <NavLink key={to} to={to} end={to === '/dashboard'} aria-label={translate(label)} title={translate(label)}
              className={({ isActive }) => isActive ? 'app-nav-link app-nav-link--active' : 'app-nav-link'}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={icon} />
              </svg>
              <span className="sidebar-nav-label">{translate(label)}</span>
            </NavLink>
          ))}
        </nav>
        <div className="app-header-account">
          <div className="workspace-preferences">
            <LanguageSelector />
            <ThemeSelector />
          </div>
          <details className="workspace-account">
            <summary>
              <span className="workspace-avatar" aria-hidden="true">{initials}</span>
              <span className="workspace-account-name">{collaborator.name}</span>
            </summary>
            <div className="workspace-account-popover">
              <strong>{collaborator.name}</strong>
              <span>{collaborator.email}</span>
              <span>{collaborator.role} · {collaborator.active ? translate("Active") : translate("Inactive")}</span>
            </div>
          </details>
          <button className="secondary-button" type="button" disabled={ending} onClick={handleSignOut}>{exitLabel}</button>
        </div>
        {collapsed && <button type="button" className="sidebar-compact-account secondary-button" aria-label={translate("Account and preferences")} title={translate("Account and preferences")} onClick={() => setPreferencesOpen(true)}>
          <span className="workspace-avatar" aria-hidden="true">{initials}</span>
        </button>}
      </div>
      {preferencesOpen && <FormDrawer title={translate("Account and preferences")} onClose={() => setPreferencesOpen(false)}>
        <div className="account-drawer-content">
          <h2>{translate("Account and preferences")}</h2>
          <strong>{collaborator.name}</strong>
          <span>{collaborator.email}</span>
          <span>{collaborator.role} · {collaborator.active ? translate("Active") : translate("Inactive")}</span>
          <LanguageSelector />
          <ThemeSelector />
          <button className="secondary-button" type="button" disabled={ending} onClick={handleSignOut}>{exitLabel}</button>
        </div>
      </FormDrawer>}
      <div className="workspace-page-heading">
        <p className="eyebrow">{translate('Workspace')} / {title}</p>
        <h1>{title}</h1>
        <p className="description app-header-description">{description}</p>
        {demo && <DemoSessionNotice session={session} />}
        {endError && <p className="form-error" role="alert">{translate("The demo could not be ended. Please try again; it will also expire automatically.")}</p>}
      </div>
    </header>
  )
}
