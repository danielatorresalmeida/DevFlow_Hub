import { translate, useLanguage } from '../i18n/language'
import { LanguageSelector } from '../components/LanguageSelector'
import { ThemeSelector } from '../components/ThemeSelector'
import { Link } from 'react-router'

export function NotFoundPage() {
  useLanguage()
  return (
    <main className="page">
      <section className="card">
        <div className="public-appearance"><LanguageSelector /><ThemeSelector /></div>
        <p className="eyebrow">{translate("Error 404")}</p>
        <h1>{translate("Page not found")}</h1>

        <p className="description">
          {translate("The requested page does not exist.")}
        </p>

        <Link className="text-link" to="/login">
          {translate("Return to login")}
        </Link>
      </section>
    </main>
  )
}
