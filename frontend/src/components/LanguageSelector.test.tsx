import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { AuthContext } from '../auth/AuthContext'
import { AppHeader } from './AppHeader'
import { LanguageSelector } from './LanguageSelector'
import { domainLabel, LANGUAGE_KEY, readLanguage, setLanguage, translate, useTranslation } from '../i18n/language'

afterEach(() => {
  act(() => setLanguage('en-GB'))
  window.localStorage.removeItem(LANGUAGE_KEY)
})

function Greeting() {
  const { t } = useTranslation()
  return <h2>{t('Welcome, {name}. Here is the current state of your workspace.', { name: 'Demo Owner' })}</h2>
}

describe('Workspace language', () => {
  it('switches navigation and appearance labels without a reload', () => {
    render(<MemoryRouter initialEntries={['/dashboard']}>
      <AuthContext.Provider value={{
        session: { accessToken: 'test-token', tokenType: 'Bearer', expiresAt: Date.now() + 60000,
          collaborator: { id: 1, name: 'Demo Owner', email: 'owner@example.test', role: 'Developer', active: true } },
        isAuthenticated: true, signIn: vi.fn(), signOut: vi.fn(),
      }}>
        <AppHeader title="Demo workspace" description="Demo" />
        <Greeting />
      </AuthContext.Provider>
    </MemoryRouter>)
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'pt-PT' } })
    expect(screen.getByRole('link', { name: 'Projetos' })).toHaveAttribute('href', '/projects')
    expect(screen.getByRole('link', { name: 'Calendário' })).toBeInTheDocument()
    expect(screen.getByLabelText('Aparência')).toBeInTheDocument()
    expect(screen.getByText('Olá, Demo Owner. Este é o estado atual do seu espaço de trabalho.')).toBeInTheDocument()
    expect(document.documentElement.lang).toBe('pt-PT')
    expect(window.localStorage.getItem(LANGUAGE_KEY)).toBe('pt-PT')
    fireEvent.change(screen.getByLabelText('Idioma'), { target: { value: 'en-GB' } })
    expect(screen.getByRole('link', { name: 'Projects' })).toBeInTheDocument()
  })

  it('keeps domain values and unknown messages intact while translating known labels', () => {
    expect(domainLabel('IN_PROGRESS', 'pt-PT')).toBe('Em curso')
    expect(domainLabel('IN_PROGRESS', 'en-GB')).toBe('In progress')
    expect(translate('Unknown error {name}', { name: 'Demo' }, 'pt-PT')).toBe('Unknown error Demo')
    expect(translate('constructor', {}, 'pt-PT')).toBe('constructor')
    expect(readLanguage({ getItem: () => 'unsupported' })).toBe('en-GB')
  })

  it('uses the saved language in a new selector', () => {
    act(() => setLanguage('pt-PT'))
    render(<LanguageSelector />)
    expect(screen.getByLabelText('Idioma')).toHaveValue('pt-PT')
    expect(readLanguage(window.localStorage)).toBe('pt-PT')
  })
})
