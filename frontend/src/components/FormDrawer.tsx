import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { translate, useLanguage } from '../i18n/language'

interface FormDrawerProps {
  title: string
  onClose: () => void
  children: ReactNode
}

/** A native modal dialog provides focus containment and makes the background inert. */
export function FormDrawer({ title, onClose, children }: FormDrawerProps) {
  useLanguage()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const previous = document.activeElement
    if (typeof dialog.showModal === 'function') {
      dialog.showModal()
    } else {
      // DOM test environments may not implement the dialog API.
      dialog.setAttribute('open', '')
    }
    const first = dialog.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled]), select:not([disabled])')
    first?.focus()
    return () => {
      if (dialog.open && typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])

  function requestClose() {
    if (!ref.current?.querySelector('[aria-busy="true"]')) onClose()
  }

  return <dialog ref={ref} className="form-drawer" aria-label={title} onCancel={event => {
    event.preventDefault()
    requestClose()
  }}>
    <div className="form-drawer-inner">
      <div className="form-drawer-top">
        <span>{translate("Workspace")}</span>
        <button type="button" className="secondary-button drawer-close" aria-label={translate("Close panel")} onClick={requestClose}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </div>
      {children}
    </div>
  </dialog>
}
