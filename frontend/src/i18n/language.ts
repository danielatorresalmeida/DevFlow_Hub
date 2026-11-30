import { useSyncExternalStore } from 'react'
import { portuguese } from './pt'

export type Language = 'en-GB' | 'pt-PT'
export const LANGUAGE_KEY = 'devflow.language'
const listeners = new Set<() => void>()

export function readLanguage(storage: Pick<Storage, 'getItem'>): Language {
  try { return storage.getItem(LANGUAGE_KEY) === 'pt-PT' ? 'pt-PT' : 'en-GB' }
  catch { return 'en-GB' }
}
function initial(): Language {
  try { return readLanguage(window.localStorage) } catch { return 'en-GB' }
}
let language = initial()

export function translate(message: string, values: Record<string, string | number> = {}, locale: Language = language): string {
  const pattern = locale === 'pt-PT' && Object.prototype.hasOwnProperty.call(portuguese, message) ? portuguese[message] : message
  return pattern.replace(/\{(\w+)\}/g, (match, key: string) => Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match)
}
export function domainLabel(value: string, locale: Language = language): string {
  const known: Record<string, string> = {
    PENDING: 'Pending', IN_PROGRESS: 'In progress', REVIEW: 'Review', COMPLETED: 'Completed',
    PLANNED: 'Planned', ACTIVE: 'Active', INACTIVE: 'Inactive', LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High',
    OWNER: 'Owner', MANAGER: 'Manager', CONTRIBUTOR: 'Contributor', VIEWER: 'Viewer',
  }
  return translate(Object.prototype.hasOwnProperty.call(known, value) ? known[value] : value, {}, locale)
}
function notify() {
  document.documentElement.lang = language
  listeners.forEach(listener => listener())
}
export function setLanguage(next: Language) {
  language = next
  try { window.localStorage.setItem(LANGUAGE_KEY, next) } catch { /* session preference still works */ }
  notify()
}
export function initialiseLanguage() {
  document.documentElement.lang = language
  window.addEventListener('storage', event => {
    if (event.key === LANGUAGE_KEY || event.key === null) { language = initial(); notify() }
  })
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function getLanguage(): Language { return language }
export function useLanguage() {
  return useSyncExternalStore(subscribe, () => language, () => 'en-GB' as Language)
}
export function useTranslation() {
  const locale = useLanguage()
  return { locale, t: (message: string, values?: Record<string, string | number>) => translate(message, values, locale),
    label: (value: string) => domainLabel(value, locale) }
}
