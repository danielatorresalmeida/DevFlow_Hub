import { translate, useLanguage, getLanguage } from '../i18n/language'
import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { createDocument, deleteAttachment, deleteDocument, getAttachments, getDocuments, updateDocument, uploadAttachment } from '../api/documentsApi'
import { apiDownload } from '../api/apiClient'
import { isDemoMode } from '../api/demoApi'
import type { AttachmentMetadata, WorkspaceDocument } from '../api/documentsApi'
import { getProjectMembers } from '../api/projectMembershipsApi'
import type { AuthSession } from '../types/auth'
import type { ProjectMembershipRole } from '../types/projectMembership'

interface Props {
  kind: 'projects' | 'tasks'
  parentId: number
  projectId: number | null
  standaloneAssigneeId?: number | null
  projectRole?: ProjectMembershipRole | null
  session: AuthSession
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : translate("The request could not be completed.")
}

function AttachmentList({ documentId, session, canManage }: { documentId: number; session: AuthSession; canManage: boolean }) {
  useLanguage()
  const [attachments, setAttachments] = useState<AttachmentMetadata[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const running = useRef(false)

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canManage || !file || running.current) return
    if (file.size === 0 || file.size > 10 * 1024 * 1024) {
      setActionError('Choose a non-empty file of at most 10 MB.')
      return
    }
    running.current = true
    setBusy(true); setActionError(null); setNotice(null)
    try {
      const saved = await uploadAttachment(documentId, file, session)
      setAttachments((current) => [...(current ?? []).filter((item) => item.id !== saved.id), saved])
      setFile(null)
      if (inputRef.current) inputRef.current.value = ''
      setNotice('Attachment uploaded.')
    } catch (failure) { setActionError(errorText(failure)) }
    finally { running.current = false; setBusy(false) }
  }

  async function removeAttachment(item: AttachmentMetadata) {
    if (!canManage || running.current || !window.confirm(translate('Delete "{name}"? This cannot be undone.', { name: item.originalFilename }))) return
    running.current = true
    setBusy(true); setActionError(null); setNotice(null)
    try {
      await deleteAttachment(item.id, session)
      setAttachments((current) => (current ?? []).filter((entry) => entry.id !== item.id))
      setNotice('Attachment deleted.')
    } catch (failure) { setActionError(errorText(failure)) }
    finally { running.current = false; setBusy(false) }
  }

  async function download(item: AttachmentMetadata) {
    if (running.current) return
    running.current = true
    setBusy(true); setActionError(null); setNotice(null)
    try {
      const blob = await apiDownload(`/api/attachments/${item.id}/content`, session)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = item.originalFilename
      document.body.append(link)
      try { link.click() } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000) }
    } catch (failure) { setActionError(errorText(failure)) }
    finally { running.current = false; setBusy(false) }
  }

  useEffect(() => {
    const controller = new AbortController()
    void getAttachments(documentId, session, controller.signal).then((items) => {
      if (!controller.signal.aborted) setAttachments(items)
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(errorText(failure))
    })
    return () => controller.abort()
  }, [documentId, session])
  return (
    <div className="document-attachments">
      <h4>{translate("Attachments")}</h4>
      {error ? <p role="alert">{translate(error ?? '')}</p> : attachments === null ? <p>{translate("Loading attachments…")}</p> :
        attachments.length === 0 ? <p>{translate("No attachments.")}</p> :
          <ul>{attachments.map((item) => <li key={item.id}>
            <strong>{item.originalFilename}</strong>
            <span>{item.contentType ?? translate("Unknown type")} · {item.sizeBytes.toLocaleString(getLanguage())} bytes</span>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => void download(item)} aria-label={translate("Download {name}", { name: item.originalFilename })}>{translate("Download")}</button>
            {canManage && <button type="button" className="task-action-button task-action-button--danger" disabled={busy} onClick={() => void removeAttachment(item)} aria-label={translate("Delete {name}", { name: item.originalFilename })}>{translate("Delete attachment")}</button>}
          </li>)}</ul>}
      {canManage && attachments !== null && !error && <form className="document-editor" onSubmit={(event) => void upload(event)}>
        <label>{translate("Attach file")}<input ref={inputRef} type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,.txt" disabled={busy} onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
        <p className="document-hint">{translate("PDF, PNG, JPEG, DOCX or UTF-8 TXT · maximum 10 MiB per file, 20 files and 50 MiB per document.")}</p>
        <button type="submit" className="task-action-button task-action-button--primary" disabled={!file || busy}>{translate("Upload file")}</button>
      </form>}
      {actionError && <p className="form-error" role="alert">{translate(actionError ?? '')}</p>}
      {notice && <p role="status">{translate(notice ?? '')}</p>}
      <p className="document-hint">{translate("Only download files from trusted collaborators. Older metadata-only attachments may not have content.")}</p>
    </div>
  )
}

export function DocumentsPanel(props: Props) {
  // Remount the workspace on resource or authenticated session changes.
  return <DocumentWorkspace key={`${props.kind}:${props.parentId}:${props.projectId}:${props.session.collaborator.id}:${props.session.expiresAt}`} {...props} />
}

function DocumentWorkspace({ kind, parentId, projectId, standaloneAssigneeId, projectRole, session }: Props) {
  useLanguage()
  const headingId = useId()
  const [documents, setDocuments] = useState<WorkspaceDocument[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [resolvedRole, setResolvedRole] = useState<ProjectMembershipRole | null>(null)
  const [query, setQuery] = useState('')
  const [openedId, setOpenedId] = useState<number | null>(null)
  const [editor, setEditor] = useState<'new' | number | null>(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const inFlight = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    void getDocuments(kind, parentId, session, controller.signal).then((items) => {
      if (!controller.signal.aborted) { setDocuments(items); setLoadError(null) }
    }).catch((failure) => {
      if (!controller.signal.aborted) setLoadError(errorText(failure))
    })
    return () => controller.abort()
  }, [kind, parentId, session, reload])

  useEffect(() => {
    if (projectId === null || projectRole !== undefined) return
    const controller = new AbortController()
    void getProjectMembers(projectId, session, controller.signal).then((members) => {
      if (!controller.signal.aborted) setResolvedRole(members.find((member) =>
        member.collaboratorId === session.collaborator.id && member.status === 'ACTIVE')?.role ?? null)
    }).catch(() => {
      if (!controller.signal.aborted) setResolvedRole(null)
    })
    return () => controller.abort()
  }, [projectId, projectRole, session, reload])

  const role = projectRole === undefined ? resolvedRole : projectRole
  const ownsStandalone = kind === 'tasks' && projectId === null && standaloneAssigneeId === session.collaborator.id
  const canManage = ownsStandalone || (projectId !== null && (role === 'OWNER' || role === 'MANAGER'))
  const canCreate = canManage || (projectId !== null && role === 'CONTRIBUTOR')
  const visible = (documents ?? []).filter((doc) =>
    [doc.title, doc.content ?? ''].some((value) => value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())))
  const maySave = editor === 'new' ? canCreate : canManage

  function startEditor(doc?: WorkspaceDocument) {
    setEditor(doc?.id ?? 'new')
    setTitle(doc?.title ?? '')
    setContent(doc?.content ?? '')
    setActionError(null)
    setNotice(null)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current || editor === null || !maySave) return
    if (!title.trim() || title.trim().length > 150) {
      setActionError('Enter a title of 1–150 characters.')
      return
    }
    inFlight.current = true
    setBusy(true)
    setActionError(null)
    setNotice(null)
    const input = {
      title: title.trim(), content: content.trim() || null,
      projectId: kind === 'projects' ? parentId : null,
      taskId: kind === 'tasks' ? parentId : null,
    }
    try {
      const saved = editor === 'new' ? await createDocument(input, session) : await updateDocument(editor, input, session)
      setDocuments((current) => [saved, ...(current ?? []).filter((doc) => doc.id !== saved.id)])
      setOpenedId(saved.id)
      setEditor(null)
      setQuery('')
      setNotice('Document saved.')
    } catch (failure) {
      setActionError(errorText(failure))
    } finally { inFlight.current = false; setBusy(false) }
  }

  async function remove(doc: WorkspaceDocument) {
    if (inFlight.current || !canManage || !window.confirm(translate('Delete "{name}" and its attachments? This cannot be undone.', { name: doc.title }))) return
    inFlight.current = true
    setBusy(true)
    setActionError(null)
    setNotice(null)
    try {
      await deleteDocument(doc.id, session)
      setDocuments((current) => (current ?? []).filter((item) => item.id !== doc.id))
      if (openedId === doc.id) setOpenedId(null)
      if (editor === doc.id) setEditor(null)
      setNotice('Document deleted.')
    } catch (failure) {
      setActionError(errorText(failure))
    } finally { inFlight.current = false; setBusy(false) }
  }

  return (
    <section className="workspace-documents" aria-labelledby={headingId} aria-busy={busy}>
      <div className="document-heading">
        <div><p className="eyebrow">{translate("Knowledge workspace")}</p><h2 id={headingId}>{translate("Documents")}</h2>
          <p>{translate(kind === 'projects' ? 'Keep notes, decisions and reference material with this project.' : 'Keep notes, decisions and reference material with this task.')}</p></div>
        {canCreate && documents !== null && !loadError &&
          <button type="button" className="task-action-button task-action-button--primary" disabled={busy || editor !== null} onClick={() => startEditor()}>{translate("New document")}</button>}
      </div>
      {loadError ? <div role="alert" className="dashboard-state dashboard-state--error">
        <p>{translate(loadError ?? '')}</p><button className="secondary-button" type="button" onClick={() => { setLoadError(null); setDocuments(null); setReload((value) => value + 1) }}>{translate("Retry documents")}</button>
      </div> : documents === null ? <p>{translate("Loading documents…")}</p> : <>
        <p className="document-hint">{canManage ? translate("Create, edit and delete documents.") : canCreate ? translate("You can create and read documents.") : translate("Read-only access.")}</p>
        <label className="document-search">{translate("Search documents")}
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={translate("Title or content")} />
        </label>
        {editor !== null && maySave && <form className="document-editor" onSubmit={(event) => void save(event)}>
          <h3>{editor === 'new' ? translate("New document") : translate("Edit document")}</h3>
          <label>{translate("Title")}<input required maxLength={150} value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)} /></label>
          <label>{translate("Content")}<textarea rows={7} value={content} disabled={busy} onChange={(event) => setContent(event.target.value)} placeholder={translate("Write your notes…")} /></label>
          <div className="document-actions">
            <button type="submit" className="task-action-button task-action-button--primary" disabled={busy}>{busy ? translate("Saving…") : translate("Save document")}</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => { setEditor(null); setActionError(null) }}>{translate("Cancel")}</button>
          </div>
        </form>}
        {actionError && <p className="form-error" role="alert">{translate(actionError ?? '')}</p>}
        {notice && <p role="status" className="task-action-message task-action-message--success">{translate(notice ?? '')}</p>}
        {visible.length === 0 && <p className="dashboard-empty-state">{documents.length === 0 ? translate("No documents yet.") : translate("No matching documents.")}</p>}
        <div className="document-list">
          {visible.map((doc) => <article key={doc.id} className="document-card">
            <div className="document-card-header">
              <button type="button" className="document-open" aria-expanded={openedId === doc.id} onClick={() => setOpenedId((current) => current === doc.id ? null : doc.id)}>{doc.title}</button>
              {canManage && <div className="document-actions">
                <button className="secondary-button" type="button" disabled={busy || editor !== null} onClick={() => startEditor(doc)} aria-label={translate("Edit {name}", { name: doc.title })}>{translate("Edit")}</button>
                <button className="task-action-button task-action-button--danger" type="button" disabled={busy || editor !== null} onClick={() => void remove(doc)} aria-label={translate("Delete {name}", { name: doc.title })}>{translate("Delete")}</button>
              </div>}
            </div>
            {openedId === doc.id && <><p className="document-content">{doc.content || translate("No content.")}</p>{isDemoMode() ? <p className="document-hint">{translate("File transfers and system administration are unavailable in the demo.")}</p> : <AttachmentList key={doc.id} documentId={doc.id} session={session} canManage={canManage} />}</>}
          </article>)}
        </div>
      </>}
    </section>
  )
}
