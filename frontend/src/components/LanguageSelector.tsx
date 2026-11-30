import { setLanguage, useTranslation } from '../i18n/language'
import type { Language } from '../i18n/language'

export function LanguageSelector() {
  const { locale, t } = useTranslation()
  return <label className="theme-selector">
    <span>{t('Language')}</span>
    <select aria-label={t('Language')} value={locale} onChange={event => setLanguage(event.target.value as Language)}>
      <option value="en-GB">English</option>
      <option value="pt-PT">Português</option>
    </select>
  </label>
}
