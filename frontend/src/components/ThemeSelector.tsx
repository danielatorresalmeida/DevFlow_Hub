import { setThemePreference, useThemePreference } from '../theme/theme'
import type { ThemePreference } from '../theme/theme'

export function ThemeSelector() {
  const preference = useThemePreference()
  return <label className="theme-selector">
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2" />
    </svg>
    <span>Appearance</span>
    <select value={preference} onChange={event => setThemePreference(event.target.value as ThemePreference)} aria-label="Appearance">
      <option value="system">System</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  </label>
}
