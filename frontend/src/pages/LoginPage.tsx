import { translate, useLanguage } from '../i18n/language'
import { LanguageSelector } from '../components/LanguageSelector'
import { ThemeSelector } from '../components/ThemeSelector'
import { useState, type FormEvent } from 'react'
import {
  Navigate,
  useLocation,
  useNavigate,
} from 'react-router'
import { authenticate } from '../api/authApi'
import { isDemoMode, startDemoSession } from '../api/demoApi'
import { ApiClientError } from '../api/apiClient'
import { useAuth } from '../auth/useAuth'

interface LoginLocationState {
  from?: string
}

export function LoginPage() {
  useLanguage()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<
    Record<string, string>
  >({})
  const [isSubmitting, setIsSubmitting] = useState(false)

  const { isAuthenticated, signIn } = useAuth()
  const demo = isDemoMode()
  const location = useLocation()
  const navigate = useNavigate()

  const locationState =
    location.state as LoginLocationState | null

  const requestedPath = locationState?.from

  const destination =
    requestedPath?.startsWith('/')
      ? requestedPath
      : '/dashboard'

  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />
  }

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault()

    setFormError('')
    setFieldErrors({})
    setIsSubmitting(true)

    try {
      const response = await authenticate({
        email: email.trim(),
        password,
      })

      signIn(response)
      navigate(destination, { replace: true })
    } catch (error) {
      if (error instanceof ApiClientError) {
        setFormError(error.message)
        setFieldErrors(error.validationErrors)
      } else {
        setFormError(
          'The authentication service is currently unavailable.',
        )
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleDemo() {
    setFormError('')
    setIsSubmitting(true)
    try {
      const response = await startDemoSession()
      signIn(response)
      navigate('/dashboard', { replace: true })
    } catch (error) {
      setFormError(error instanceof ApiClientError && error.status === 429
        ? 'All demo sessions are currently occupied. Please try again shortly.'
        : 'The demo is currently unavailable. Please try again later.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="page">
      <section className="card">
        <div className="public-appearance"><LanguageSelector /><ThemeSelector /></div>
        <p className="eyebrow">DevFlow Hub</p>
        <h1>{translate(demo ? "Explore the live demo" : "Sign in")}</h1>

        <p className="description">
          {translate(demo ? "Explore a fictional workspace for 15 minutes. No account is required." : "Access the DevFlow Hub workspace using your account.")}
        </p>

        {formError && (
          <p className="form-error" role="alert">
            {translate(formError ?? '')}
          </p>
        )}

        {demo ? (
          <div className="form">
            <p className="description">{translate("Changes are private to your session and will be reset when it ends. Please do not enter personal information.")}</p>
            <p className="description">{translate("File transfers and system administration are unavailable in the demo.")}</p>
            <button type="button" disabled={isSubmitting} onClick={handleDemo}>
              {translate(isSubmitting ? "Preparing your workspace..." : "Start demo")}
            </button>
          </div>
        ) : (
        <form className="form" onSubmit={handleSubmit}>
          <label htmlFor="email">{translate("Email")}</label>

          <input
            id="email"
            name="email"
            type="email"
            value={email}
            placeholder="name@example.com"
            autoComplete="email"
            maxLength={150}
            required
            disabled={isSubmitting}
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={
              fieldErrors.email ? 'email-error' : undefined
            }
            onChange={(event) => setEmail(event.target.value)}
          />

          {fieldErrors.email && (
            <span
              id="email-error"
              className="field-error"
            >
              {translate(fieldErrors.email)}
            </span>
          )}

          <label htmlFor="password">{translate("Password")}</label>

          <input
            id="password"
            name="password"
            type="password"
            value={password}
            placeholder={translate("Enter your password")}
            autoComplete="current-password"
            maxLength={128}
            required
            disabled={isSubmitting}
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={
              fieldErrors.password
                ? 'password-error'
                : undefined
            }
            onChange={(event) =>
              setPassword(event.target.value)
            }
          />

          {fieldErrors.password && (
            <span
              id="password-error"
              className="field-error"
            >
              {translate(fieldErrors.password)}
            </span>
          )}

          <button type="submit" disabled={isSubmitting}>
            {isSubmitting ? translate("Signing in...") : translate("Sign in")}
          </button>
        </form>
        )}
      </section>
    </main>
  )
}
