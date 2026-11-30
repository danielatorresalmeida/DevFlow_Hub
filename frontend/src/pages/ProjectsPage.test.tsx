import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../auth/AuthContext'
import { getProjects } from '../api/projectsApi'
import { getCollaborators } from '../api/collaboratorsApi'
import { getTasks } from '../api/tasksApi'
import type { Task } from '../types/task'
import { ProjectsPage } from './ProjectsPage'

vi.mock('../api/projectsApi', () => ({ getProjects: vi.fn(), createProject: vi.fn(), updateProject: vi.fn() }))
vi.mock('../api/collaboratorsApi', () => ({ getCollaborators: vi.fn() }))
vi.mock('../api/tasksApi', () => ({ getTasks: vi.fn() }))

const owner = { id: 1, name: 'Demo Owner', email: 'owner@example.test', role: 'Developer', active: true }
const task: Task = {
  id: 8, title: 'Review', description: null, status: 'COMPLETED', priority: 'LOW',
  projectId: 1, assigneeId: 1, totalTimeSeconds: 0, timerActive: false,
  timerStartedAt: null, createdAt: '2026-11-30T12:00:00', updatedAt: '2026-11-30T12:00:00',
}
function renderProjects(failProgress = false) {
  vi.mocked(getProjects).mockResolvedValue([
    { id: 1, name: 'Alpha', status: 'IN_PROGRESS', description: 'Design work', startDate: null, endDate: null, managerId: 1 },
    { id: 2, name: 'Beta', status: 'PLANNED', description: 'API work', startDate: null, endDate: '2027-01-15', managerId: 1 },
  ])
  vi.mocked(getCollaborators).mockResolvedValue([owner])
  if (failProgress) vi.mocked(getTasks).mockRejectedValue(new Error('Unavailable'))
  else vi.mocked(getTasks).mockResolvedValue([task, { ...task, id: 9, status: 'PENDING' }])
  render(
    <MemoryRouter initialEntries={['/projects']}>
      <AuthContext.Provider value={{
        session: { accessToken: 'test-token', tokenType: 'Bearer', expiresAt: Date.now() + 60000, collaborator: owner },
        isAuthenticated: true, signIn: vi.fn(), signOut: vi.fn(),
      }}>
        <ProjectsPage />
      </AuthContext.Provider>
    </MemoryRouter>,
  )
}

describe('Projects workspace', () => {
  it('combines status and search and resets filters', async () => {
    renderProjects()
    expect(await screen.findByRole('link', { name: 'Alpha' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Planned 1' }))
    expect(screen.queryByRole('link', { name: 'Alpha' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Beta' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Search projects'), { target: { value: 'Design' } })
    expect(screen.getByRole('heading', { name: 'No matching projects' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.getByRole('link', { name: 'Alpha' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Beta' })).toBeInTheDocument()
  })

  it('shows actual visible task progress and sorts missing deadlines last', async () => {
    renderProjects()
    expect(await screen.findByText('1 of 2 visible tasks completed')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Task completion for Alpha' })).toHaveAttribute('value', '1')
    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'deadline' } })
    expect(within(screen.getAllByRole('article')[0]).getByRole('link', { name: 'Beta' })).toBeInTheDocument()
  })

  it('retains the project list when task progress is unavailable', async () => {
    renderProjects(true)
    expect(await screen.findByRole('link', { name: 'Alpha' })).toBeInTheDocument()
    expect(screen.getAllByText('Task progress unavailable')).toHaveLength(2)
  })
})
