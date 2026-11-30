import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createDocument, deleteAttachment, deleteDocument, getAttachments, getDocuments, updateDocument, uploadAttachment } from '../api/documentsApi'
import { getProjectMembers } from '../api/projectMembershipsApi'
import type { WorkspaceDocument } from '../api/documentsApi'
import type { AuthSession } from '../types/auth'
import type { ProjectMembershipRole } from '../types/projectMembership'
import { DocumentsPanel } from './DocumentsPanel'

vi.mock('../api/documentsApi', () => ({
  createDocument: vi.fn(), deleteAttachment: vi.fn(), deleteDocument: vi.fn(), getAttachments: vi.fn(),
  getDocuments: vi.fn(), updateDocument: vi.fn(), uploadAttachment: vi.fn(),
}))
vi.mock('../api/projectMembershipsApi', () => ({ getProjectMembers: vi.fn() }))

const session: AuthSession = {
  accessToken: 'test-token', tokenType: 'Bearer', expiresAt: Date.now() + 60000,
  collaborator: { id: 1, name: 'Owner', email: 'owner@example.test', role: 'Developer', active: true },
}
const doc: WorkspaceDocument = {
  id: 12, title: 'Architecture', content: 'API decisions', projectId: 7, taskId: null,
  createdAt: '2026-11-30T12:00:00', updatedAt: '2026-11-30T12:00:00',
}
function renderProject(role: ProjectMembershipRole) {
  render(<DocumentsPanel kind="projects" parentId={7} projectId={7} projectRole={role} session={session} />)
}

describe('DocumentsPanel', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(getDocuments).mockResolvedValue([doc])
    vi.mocked(getAttachments).mockResolvedValue([{ id: 1, documentId: 12, originalFilename: 'notes.txt', contentType: 'text/plain', sizeBytes: 12, createdAt: '' }])
    vi.mocked(createDocument).mockResolvedValue({ ...doc, id: 13, title: 'New notes' })
    vi.mocked(updateDocument).mockResolvedValue({ ...doc, title: 'Updated notes' })
    vi.mocked(deleteDocument).mockResolvedValue(undefined)
    vi.mocked(deleteAttachment).mockResolvedValue(undefined)
  })

  it('creates a project document without changing its parent', async () => {
    renderProject('OWNER')
    fireEvent.click(await screen.findByRole('button', { name: 'New document' }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'New notes' } })
    fireEvent.change(screen.getByLabelText('Content'), { target: { value: 'Reference' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save document' }))
    expect(await screen.findByText('Document saved.')).toBeInTheDocument()
    expect(createDocument).toHaveBeenCalledWith({ title: 'New notes', content: 'Reference', projectId: 7, taskId: null }, session)
  })

  it('allows contributors to create but not edit or delete', async () => {
    renderProject('CONTRIBUTOR')
    expect(await screen.findByRole('button', { name: 'New document' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit Architecture' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete Architecture' })).not.toBeInTheDocument()
  })

  it('uploads a file only for a document manager and shows the returned metadata', async () => {
    vi.mocked(uploadAttachment).mockResolvedValue({
      id: 2, documentId: 12, originalFilename: 'reference.txt', contentType: 'text/plain', sizeBytes: 9, createdAt: '',
    })
    renderProject('OWNER')
    fireEvent.click(await screen.findByRole('button', { name: 'Architecture' }))
    const picker = await screen.findByLabelText('Attach file')
    const file = new File(['reference'], 'reference.txt', { type: 'text/plain' })
    fireEvent.change(picker, { target: { files: [file] } })
    fireEvent.click(screen.getByRole('button', { name: 'Upload file' }))
    expect(await screen.findByText('Attachment uploaded.')).toBeInTheDocument()
    expect(screen.getByText('reference.txt')).toBeInTheDocument()
    expect(uploadAttachment).toHaveBeenCalledWith(12, file, session)
  })

  it('removes an attachment after confirmation and successful API response', async () => {
    renderProject('MANAGER')
    fireEvent.click(await screen.findByRole('button', { name: 'Architecture' }))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(await screen.findByRole('button', { name: 'Delete notes.txt' }))
    expect(await screen.findByText('Attachment deleted.')).toBeInTheDocument()
    expect(deleteAttachment).toHaveBeenCalledWith(1, session)
    expect(screen.queryByText('notes.txt')).not.toBeInTheDocument()
    confirm.mockRestore()
  })

  it('lets viewers read content and attachment metadata only', async () => {
    renderProject('VIEWER')
    fireEvent.click(await screen.findByRole('button', { name: 'Architecture' }))
    expect(screen.getByText('API decisions')).toBeInTheDocument()
    expect(await screen.findByText('notes.txt')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download notes.txt' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Attach file')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete notes.txt' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New document' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit Architecture' })).not.toBeInTheDocument()
  })

  it('updates and deletes a document only after successful responses', async () => {
    renderProject('MANAGER')
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Architecture' }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Updated notes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save document' }))
    expect(await screen.findByRole('button', { name: 'Updated notes' })).toBeInTheDocument()
    expect(updateDocument).toHaveBeenCalledWith(12, { title: 'Updated notes', content: 'API decisions', projectId: 7, taskId: null }, session)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'Delete Updated notes' }))
    expect(await screen.findByText('Document deleted.')).toBeInTheDocument()
    expect(deleteDocument).toHaveBeenCalledWith(12, session)
    expect(screen.queryByRole('button', { name: 'Updated notes' })).not.toBeInTheDocument()
    confirm.mockRestore()
  })

  it('assigns a new standalone document only to its task', async () => {
    vi.mocked(getDocuments).mockResolvedValue([])
    render(<DocumentsPanel kind="tasks" parentId={9} projectId={null} standaloneAssigneeId={1} session={session} />)
    fireEvent.click(await screen.findByRole('button', { name: 'New document' }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Task note' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save document' }))
    await waitFor(() => expect(createDocument).toHaveBeenCalledWith({ title: 'Task note', content: null, projectId: null, taskId: 9 }, session))
  })

  it('uses project membership rather than task assignment for project-task documents', async () => {
    vi.mocked(getProjectMembers).mockResolvedValue([{
      id: 1, projectId: 7, collaboratorId: 1, collaboratorName: 'Owner', collaboratorRole: 'Developer',
      role: 'CONTRIBUTOR', status: 'ACTIVE', version: 0, createdAt: '', updatedAt: '',
    }])
    render(<DocumentsPanel kind="tasks" parentId={9} projectId={7} standaloneAssigneeId={1} session={session} />)
    expect(await screen.findByRole('button', { name: 'New document' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit Architecture' })).not.toBeInTheDocument()
  })

  it('retains the document and shows the API error on a rejected save', async () => {
    vi.mocked(updateDocument).mockRejectedValue(new Error('Access denied'))
    renderProject('OWNER')
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Architecture' }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Denied edit' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save document' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Access denied')
    expect(screen.getByRole('button', { name: 'Architecture' })).toBeInTheDocument()
  })
})
