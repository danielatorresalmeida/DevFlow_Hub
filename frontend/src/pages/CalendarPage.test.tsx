import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../auth/AuthContext'
import { getTasks } from '../api/tasksApi'
import { getProjects } from '../api/projectsApi'
import { getCollaborators } from '../api/collaboratorsApi'
import type { Task } from '../types/task'
import { dateKey, addDays } from '../utils/calendar'
import { CalendarPage } from './CalendarPage'

vi.mock('../api/tasksApi', () => ({ getTasks: vi.fn(), createTask: vi.fn(), updateTask: vi.fn() }))
vi.mock('../api/projectsApi', () => ({ getProjects: vi.fn() }))
vi.mock('../api/collaboratorsApi', () => ({ getCollaborators: vi.fn() }))

const owner = { id: 1, name: 'Demo Owner', email: 'owner@example.test', role: 'Developer', active: true }
const now = new Date()
const today = dateKey(now)
const base: Task = {
  id: 1, title: 'Release notes', description: null, status: 'PENDING', priority: 'HIGH',
  projectId: 7, assigneeId: 1, plannedStartDate: today, dueDate: today,
  totalTimeSeconds: 0, timerActive: false, timerStartedAt: null, createdAt: '', updatedAt: '',
}
function renderCalendar() {
  vi.mocked(getTasks).mockResolvedValue([
    base,
    { ...base, id: 2, title: 'Late review', plannedStartDate: dateKey(addDays(now, -2)), dueDate: dateKey(addDays(now, -1)) },
    { ...base, id: 3, title: 'Unplanned note', projectId: null, plannedStartDate: null, dueDate: null },
  ])
  vi.mocked(getProjects).mockResolvedValue([{ id: 7, name: 'Release', description: null, status: 'IN_PROGRESS', startDate: null, endDate: null, managerId: 1 }])
  vi.mocked(getCollaborators).mockResolvedValue([owner])
  render(<MemoryRouter initialEntries={['/calendar']}>
    <AuthContext.Provider value={{
      session: { accessToken: 'test-token', tokenType: 'Bearer', expiresAt: Date.now() + 60000, collaborator: owner },
      isAuthenticated: true, signIn: vi.fn(), signOut: vi.fn(),
    }}><CalendarPage /></AuthContext.Provider>
  </MemoryRouter>)
}

describe('Calendar workspace', () => {
  it('displays real tasks, switches to a week and filters by project', async () => {
    renderCalendar()
    const agenda = await screen.findByRole('region', { name: 'Selected day' })
    expect(within(agenda).getByRole('link', { name: /Release notes/ })).toHaveAttribute('href', '/tasks/1')
    expect(within(screen.getByRole('region', { name: 'Overdue tasks' })).getByRole('link', { name: /Late review/ })).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Unscheduled tasks' })).getByRole('link', { name: /Unplanned note/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Week' }))
    expect(screen.getAllByRole('button').filter(button => button.hasAttribute('aria-current') && button.getAttribute('aria-current') === 'date')).toHaveLength(1)
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'personal' } })
    expect(within(agenda).getByText('No tasks scheduled.')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Overdue tasks' })).getByText('No overdue tasks.')).toBeInTheDocument()
  })
})
