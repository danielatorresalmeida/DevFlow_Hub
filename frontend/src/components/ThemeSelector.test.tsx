import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ThemeSelector } from './ThemeSelector'
import { readTheme, resolveTheme, setThemePreference, THEME_KEY } from '../theme/theme'

afterEach(() => {
  setThemePreference('system')
  window.localStorage.removeItem(THEME_KEY)
})

describe('Appearance preferences', () => {
  it('resolves system appearance without overriding explicit choices', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
  })

  it('falls back to system when storage is invalid or unavailable', () => {
    expect(readTheme({ getItem: () => 'invalid' })).toBe('system')
    expect(readTheme({ getItem: () => { throw new Error('Storage disabled') } })).toBe('system')
  })

  it('applies and persists the selection across controls', () => {
    render(<><ThemeSelector /><ThemeSelector /></>)
    const controls = screen.getAllByLabelText('Appearance')
    fireEvent.change(controls[0], { target: { value: 'dark' } })
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark')
    expect(controls[1]).toHaveValue('dark')
    fireEvent.change(controls[1], { target: { value: 'light' } })
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(readTheme(window.localStorage)).toBe('light')
  })
})
