import { apiRequest } from './apiClient'
import type { AuthSession } from '../types/auth'

export interface WorkspaceDocument {
  id: number
  title: string
  content: string | null
  projectId: number | null
  taskId: number | null
  createdAt: string
  updatedAt: string
}

export type DocumentInput = Pick<WorkspaceDocument, 'title' | 'content' | 'projectId' | 'taskId'>

export interface AttachmentMetadata {
  id: number
  documentId: number
  originalFilename: string
  contentType: string | null
  sizeBytes: number
  createdAt: string
}

export function getDocuments(kind: 'projects' | 'tasks', id: number, session: AuthSession, signal?: AbortSignal) {
  return apiRequest<WorkspaceDocument[]>(`/api/${kind}/${id}/documents`, { method: 'GET', signal }, session)
}

export function createDocument(input: DocumentInput, session: AuthSession) {
  return apiRequest<WorkspaceDocument>('/api/documents', { method: 'POST', body: JSON.stringify(input) }, session)
}

export function updateDocument(id: number, input: DocumentInput, session: AuthSession) {
  return apiRequest<WorkspaceDocument>(`/api/documents/${id}`, { method: 'PUT', body: JSON.stringify(input) }, session)
}

export function deleteDocument(id: number, session: AuthSession) {
  return apiRequest<void>(`/api/documents/${id}`, { method: 'DELETE' }, session)
}

export function getAttachments(id: number, session: AuthSession, signal?: AbortSignal) {
  return apiRequest<AttachmentMetadata[]>(`/api/documents/${id}/attachments`, { method: 'GET', signal }, session)
}

export function uploadAttachment(id: number, file: File, session: AuthSession) {
  const form = new FormData()
  form.append('file', file)
  return apiRequest<AttachmentMetadata>(`/api/documents/${id}/attachments`, { method: 'POST', body: form }, session)
}

export function deleteAttachment(id: number, session: AuthSession) {
  return apiRequest<void>(`/api/attachments/${id}`, { method: 'DELETE' }, session)
}
