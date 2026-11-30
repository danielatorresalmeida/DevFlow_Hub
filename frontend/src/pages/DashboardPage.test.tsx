import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../auth/AuthContext'
import type { DashboardSummary } from '../types/dashboard'
import { getTasks } from '../api/tasksApi'
import { getDashboardSummary } from '../api/dashboardApi'
import { DashboardPage } from './DashboardPage'

vi.mock('../api/tasksApi', () => ({ getTasks: vi.fn() }))
vi.mock('../api/dashboardApi', () => ({ getDashboardSummary: vi.fn() }))

const summary: DashboardSummary = {
  collaboratorCount: 6, projectCount: 1, taskCount: 3, programCount: 0,
  pendingTaskCount: 1, inProgressTaskCount: 1, reviewTaskCount: 0,
  completedTaskCount: 1, trackedTimeSeconds: 3660,
  recentTasks: [{
    id: 8, title: 'Review permissions', status: 'IN_PROGRESS', priority: 'HIGH',
    updatedAt: null, assigneeName: 'Demo Owner',
  }],
  upcomingProjects: [{
    id: 4, name: 'Interview Workspace', status: 'IN_PROGRESS',
    endDate: '2027-01-15', managerName: 'Demo Owner',
  }],
}

function renderDashboard(value: DashboardSummary) {
  vi.mocked(getDashboardSummary).mockResolvedValue(value)
  vi.mocked(getTasks).mockResolvedValue([])
  render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <AuthContext.Provider value={{
        session: {
          accessToken: 'test-token', tokenType: 'Bearer', expiresAt: Date.now() + 60_000,
          collaborator: { id: 1, name: 'Demo Owner', email: 'owner@example.test', role: 'Developer', active: true },
        },
        isAuthenticated: true, signIn: vi.fn(), signOut: vi.fn(),
      }}>
        <DashboardPage />
      </AuthContext.Provider>
    </MemoryRouter>,
  )
}

describe('Workspace dashboard', () => {
  it('links real activity to detail routes and separates organisation totals', async () => {
    renderDashboard(summary)
    expect(await screen.findByText('33% completed')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Review permissions' })).toHaveAttribute('href', '/tasks/8')
    expect(screen.getByRole('link', { name: 'Interview Workspace' })).toHaveAttribute('href', '/projects/4')
    expect(screen.getByText('1h 1m')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Organisation totals' })).getByText('6')).toBeInTheDocument()
    expect(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
  })

  it('renders a zero-task workspace without invalid percentages', async () => {
    renderDashboard({ ...summary, taskCount: 0, pendingTaskCount: 0,
      inProgressTaskCount: 0, completedTaskCount: 0, recentTasks: [], upcomingProjects: [] })
    expect(await screen.findByText('0% completed')).toBeInTheDocument()
    expect(screen.getByText('No tasks have been recorded yet.')).toBeInTheDocument()
    expect(screen.getByText('No upcoming project deadlines.')).toBeInTheDocument()
  })
})
