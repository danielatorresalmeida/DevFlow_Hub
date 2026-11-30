import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../auth/AuthContext'
import { ApiClientError } from '../api/apiClient'
import { getProjects } from '../api/projectsApi'
import { getCollaborators } from '../api/collaboratorsApi'
import { getProjectMembers } from '../api/projectMembershipsApi'
import { changeTaskStatus, getTasks } from '../api/tasksApi'
import type { ProjectMembershipRole } from '../types/projectMembership'
import type { Task } from '../types/task'
import { TasksPage } from './TasksPage'
import { setLanguage } from '../i18n/language'

vi.mock('../api/projectsApi', () => ({ getProjects: vi.fn() }))
vi.mock('../api/collaboratorsApi', () => ({ getCollaborators: vi.fn() }))
vi.mock('../api/projectMembershipsApi', () => ({ getProjectMembers: vi.fn() }))
vi.mock('../api/tasksApi', () => ({ getTasks: vi.fn(), createTask: vi.fn(), updateTask: vi.fn(), changeTaskStatus: vi.fn() }))

const owner = { id: 1, name: 'Demo Owner', email: 'owner@example.test', role: 'Developer', active: true }
const task: Task = {
  id: 8, title: 'Review permissions', description: null, status: 'PENDING', priority: 'HIGH',
  projectId: 1, assigneeId: 1, totalTimeSeconds: 30, timerActive: false,
  timerStartedAt: null, createdAt: '2026-11-30T12:00:00', updatedAt: '2026-11-30T12:00:00',
}
function renderBoard(role: ProjectMembershipRole, timerActive = false) {
  vi.clearAllMocks()
  vi.mocked(getProjects).mockResolvedValue([{ id: 1, name: 'Alpha', status: 'IN_PROGRESS', description: null, startDate: null, endDate: null, managerId: 1 }])
  vi.mocked(getCollaborators).mockResolvedValue([owner])
  vi.mocked(getTasks).mockResolvedValue([{ ...task, timerActive }])
  vi.mocked(getProjectMembers).mockResolvedValue([{
    id: 1, projectId: 1, collaboratorId: 1, collaboratorName: owner.name,
    collaboratorRole: owner.role, role, status: 'ACTIVE', version: 0,
    createdAt: '', updatedAt: '',
  }])
  vi.mocked(changeTaskStatus).mockResolvedValue({ ...task, status: 'REVIEW' })
  render(
    <MemoryRouter initialEntries={['/tasks']}>
      <AuthContext.Provider value={{
        session: { accessToken: 'test-token', tokenType: 'Bearer', expiresAt: Date.now() + 60000, collaborator: owner },
        isAuthenticated: true, signIn: vi.fn(), signOut: vi.fn(),
      }}>
        <TasksPage />
      </AuthContext.Provider>
    </MemoryRouter>,
  )
}

describe('Task board', () => {
  it('moves a task only after the API returns the persisted status', async () => {
    renderBoard('OWNER')
    fireEvent.change(await screen.findByLabelText('Move Review permissions'), { target: { value: 'REVIEW' } })
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Review' })).getByRole('link', { name: task.title })).toBeInTheDocument())
    expect(changeTaskStatus).toHaveBeenCalledWith(8, 'REVIEW', expect.anything())
    fireEvent.click(screen.getByRole('button', { name: 'List' }))
    expect(screen.getByRole('heading', { name: task.title })).toBeInTheDocument()
  })

  it('retranslates an existing move confirmation without changing the task title', async () => {
    renderBoard('OWNER')
    fireEvent.change(await screen.findByLabelText('Move Review permissions'), { target: { value: 'REVIEW' } })
    expect(await screen.findByText('Task #8 moved to Review.')).toBeInTheDocument()
    try {
      act(() => setLanguage('pt-PT'))
      expect(screen.getByText('Tarefa n.º 8 movida para o estado «Em revisão».')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: task.title })).toBeInTheDocument()
      act(() => setLanguage('en-GB'))
      expect(screen.getByText('Task #8 moved to Review.')).toBeInTheDocument()
    } finally {
      act(() => setLanguage('en-GB'))
    }
  })

  it('does not expose move controls for viewers', async () => {
    renderBoard('VIEWER')
    expect(await screen.findByRole('link', { name: task.title })).toBeInTheDocument()
    expect(screen.queryByLabelText('Move Review permissions')).not.toBeInTheDocument()
  })

  it('protects tasks with active timers', async () => {
    renderBoard('OWNER', true)
    expect(await screen.findByText('Pause timer before moving')).toBeInTheDocument()
    expect(screen.queryByLabelText('Move Review permissions')).not.toBeInTheDocument()
  })

  it('retains the original status on API rejection', async () => {
    renderBoard('OWNER')
    vi.mocked(changeTaskStatus).mockRejectedValue(new ApiClientError(400, 'Pause the active timer before changing task status.'))
    fireEvent.change(await screen.findByLabelText('Move Review permissions'), { target: { value: 'REVIEW' } })
    expect(await screen.findByRole('alert')).toHaveTextContent('Pause the active timer')
    expect(within(screen.getByRole('region', { name: 'Pending' })).getByRole('link', { name: task.title })).toBeInTheDocument()
  })

  it('filters both board and list', async () => {
    renderBoard('OWNER')
    expect(await screen.findByRole('link', { name: task.title })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'LOW' } })
    expect(screen.getByRole('heading', { name: 'No matching tasks' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'List' }))
    expect(screen.queryByRole('heading', { name: task.title })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.getByRole('heading', { name: task.title })).toBeInTheDocument()
  })
})
