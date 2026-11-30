import { useEffect, useState } from 'react'
import { translate, useLanguage } from '../i18n/language'
import type { AuthSession } from '../types/auth'

function remaining(expiresAt: number) {
  return Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
}

export function DemoSessionNotice({ session }: { session: AuthSession }) {
  useLanguage()
  const [seconds, setSeconds] = useState(() => remaining(session.expiresAt))

  useEffect(() => {
    const update = () => setSeconds(remaining(session.expiresAt))
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [session.expiresAt])

  const time = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
  return (
    <aside className="demo-session-notice" aria-label={translate("Demo session")}>
      <strong>{translate("Demo session")}</strong>
      <span>{translate("Time remaining")}: <time role="timer" aria-live="off">{time}</time></span>
      <span>{translate("All changes are temporary.")}</span>
    </aside>
  )
}
