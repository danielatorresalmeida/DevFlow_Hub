import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../auth/AuthProvider'
import { LoginPage } from './LoginPage'
import { setLanguage } from '../i18n/language'
import { AppHeader } from '../components/AppHeader'
import { saveAuthSession } from '../auth/authStorage'
import type { LoginResponse } from '../types/auth'

const response: LoginResponse = {
  accessToken: 'demo-test-token', tokenType: 'Bearer', expiresIn: 900,
  collaborator: { id: 1, name: 'Demo Visitor', email: 'visitor@workspace.example', role: 'Developer', active: true },
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  setLanguage('en-GB')
})

describe('opt-in demo frontend', () => {
  it('keeps the normal sign-in form by default', () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false')
    render(<MemoryRouter><AuthProvider><LoginPage /></AuthProvider></MemoryRouter>)
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start demo' })).not.toBeInTheDocument()
  })

  it('translates entry and capacity errors without requesting personal information', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true')
    setLanguage('pt-PT')
    const fetcher = vi.fn().mockResolvedValue(json({ message: 'Capacity unavailable' }, 429))
    vi.stubGlobal('fetch', fetcher)
    render(<MemoryRouter><AuthProvider><LoginPage /></AuthProvider></MemoryRouter>)
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar demonstração' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Todas as sessões de demonstração estão ocupadas')
    expect(fetcher).toHaveBeenCalledWith('/api/demo/session', expect.objectContaining({ method: 'POST' }))
    const options = fetcher.mock.calls[0][1] as RequestInit
    expect(new Headers(options.headers).get('X-DevFlow-Demo')).toBe('1')
  })

  it('stores the temporary session separately after successful allocation', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true')
    sessionStorage.setItem('devflow.auth.session', 'ordinary-session')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(response)))
    render(<MemoryRouter initialEntries={['/login']}><AuthProvider><LoginPage /></AuthProvider></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Start demo' }))
    await waitFor(() => expect(sessionStorage.getItem('devflow.demo.session')).toContain('demo-test-token'))
    expect(sessionStorage.getItem('devflow.auth.session')).toBe('ordinary-session')
  })

  it('shows remaining time and revokes the session before clearing it', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true')
    saveAuthSession({ accessToken: response.accessToken, tokenType: 'Bearer',
      collaborator: response.collaborator, expiresAt: Date.now() + 900000 })
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetcher)
    render(<MemoryRouter><AuthProvider><AppHeader title="Dashboard" description="Workspace" /></AuthProvider></MemoryRouter>)
    expect(screen.getByRole('timer')).toHaveTextContent('15:00')
    fireEvent.click(screen.getByRole('button', { name: 'End demo' }))
    await waitFor(() => expect(sessionStorage.getItem('devflow.demo.session')).toBeNull())
    expect(fetcher).toHaveBeenCalledWith('/api/demo/session/end', expect.objectContaining({ method: 'POST' }))
    expect(new Headers((fetcher.mock.calls[0][1] as RequestInit).headers).get('Authorization')).toBe('Bearer demo-test-token')
  })
})
