import { useSyncExternalStore } from 'react'

export type ThemePreference = 'light' | 'dark' | 'system'
export const THEME_KEY = 'devflow.theme'
const listeners = new Set<() => void>()

export function readTheme(storage: Pick<Storage, 'getItem'>): ThemePreference {
  try {
    const value = storage.getItem(THEME_KEY)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    return 'system'
  }
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean): 'light' | 'dark' {
  return preference === 'system' ? (systemDark ? 'dark' : 'light') : preference
}

function initialPreference(): ThemePreference {
  try { return readTheme(window.localStorage) } catch { return 'system' }
}
let preference = initialPreference()
let media: MediaQueryList | undefined

function applyTheme() {
  document.documentElement.dataset.theme = resolveTheme(preference, media?.matches ?? false)
}

function notify() {
  applyTheme()
  listeners.forEach(listener => listener())
}

export function setThemePreference(next: ThemePreference) {
  preference = next
  try { window.localStorage.setItem(THEME_KEY, next) } catch { /* still applies for this session */ }
  notify()
}

export function initialiseTheme() {
  if (typeof window.matchMedia === 'function') {
    media = window.matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener('change', applyTheme)
  }
  window.addEventListener('storage', event => {
    if (event.key === THEME_KEY || event.key === null) {
      preference = initialPreference()
      notify()
    }
  })
  applyTheme()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useThemePreference() {
  return useSyncExternalStore(subscribe, () => preference, () => 'system' as ThemePreference)
}
