import { translate, useLanguage, getLanguage } from '../i18n/language'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import {
  ApiClientError,
} from '../api/apiClient'
import { getDashboardSummary } from '../api/dashboardApi'
import { useAuth } from '../auth/useAuth'
import { AppHeader } from '../components/AppHeader'
import type {
  DashboardProjectItem,
  DashboardSummary,
  DashboardTaskItem,
} from '../types/dashboard'

const dateFormatter = () => new Intl.DateTimeFormat(getLanguage(), {
  dateStyle: 'medium',
})

const dateTimeFormatter = () => new Intl.DateTimeFormat(getLanguage(), {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function formatStatus(value: string): string {
  return translate(value
    .toLowerCase()
    .split('_')
    .map((part) => (
      part.charAt(0).toUpperCase() + part.slice(1)
    ))
    .join(' '))
}

function getStatusClassName(status: string): string {
  const normalizedStatus = status
    .toLowerCase()
    .replace(/_/g, '-')

  return `status-badge status-badge--${normalizedStatus}`
}

function formatTrackedTime(totalSeconds: number): string {
  if (totalSeconds < 60) {
    return `${totalSeconds}s`
  }

  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor(
    (totalSeconds % 3600) / 60,
  )

  if (hours === 0) {
    return `${minutes}m`
  }

  return `${hours}h ${minutes}m`
}

function formatDate(value: string): string {
  const [year, month, day] = value
    .split('-')
    .map(Number)

  return dateFormatter().format(
    new Date(year, month - 1, day),
  )
}

function formatDateTime(value: string | null): string {
  if (!value) {
    return translate("No activity recorded")
  }

  return dateTimeFormatter().format(new Date(value))
}

function RecentTask({ task }: {
  task: DashboardTaskItem
}) {
  useLanguage()
  return (
    <li className="dashboard-list-item">
      <div className="dashboard-list-main">
        <Link className="workspace-item-link" to={`/tasks/${task.id}`}>{task.title}</Link>
        <span>{translate("Assigned to {name}", { name: task.assigneeName })}</span>
      </div>

      <div className="dashboard-list-meta">
        <span className={getStatusClassName(task.status)}>
          {formatStatus(task.status)}
        </span>

        <span>{formatStatus(task.priority)}</span>

        <time dateTime={task.updatedAt ?? undefined}>
          {formatDateTime(task.updatedAt)}
        </time>
      </div>
    </li>
  )
}

function UpcomingProject({ project }: {
  project: DashboardProjectItem
}) {
  useLanguage()
  return (
    <li className="dashboard-list-item">
      <div className="dashboard-list-main">
        <Link className="workspace-item-link" to={`/projects/${project.id}`}>{project.name}</Link>
        <span>{translate("Managed by {name}", { name: project.managerName })}</span>
      </div>

      <div className="dashboard-list-meta">
        <span className={getStatusClassName(project.status)}>
          {formatStatus(project.status)}
        </span>

        <time dateTime={project.endDate}>
          {translate("Due {date}", { date: formatDate(project.endDate) })}
        </time>
      </div>
    </li>
  )
}

export function DashboardPage() {
  useLanguage()
  const { session } = useAuth()

  const [summary, setSummary] =
    useState<DashboardSummary | null>(null)

  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] =
    useState<string | null>(null)

  const [reloadVersion, setReloadVersion] = useState(0)

  useEffect(() => {
    if (!session) {
      return
    }

    const currentSession = session
    const controller = new AbortController()

    async function loadDashboard() {
      setIsLoading(true)
      setErrorMessage(null)
      setSummary(null)

      try {
        const response = await getDashboardSummary(
          currentSession,
          controller.signal,
        )

        if (!controller.signal.aborted) setSummary(response)
      } catch (error) {
        if (controller.signal.aborted) {
          return
        }

        if (
          error instanceof ApiClientError &&
          error.status === 401
        ) {
          return
        }

        setErrorMessage(
          error instanceof Error
            ? error.message
            : translate("The dashboard could not be loaded."),
        )
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false)
        }
      }
    }

    void loadDashboard()

    return () => {
      controller.abort()
    }
  }, [session, reloadVersion])

  if (!session) {
    return null
  }

  const { collaborator } = session


  function handleRetry() {
    setReloadVersion((current) => current + 1)
  }

  return (
    <main className="page workspace-dashboard">
      <section className="card card--wide">
        <AppHeader
          title={translate("Dashboard")}
          description={translate("Welcome, {name}. Here is the current state of your workspace.", { name: collaborator.name })}
        />

        <div
          className="dashboard-content"
          aria-live="polite"
        >
          {isLoading && (
            <section className="dashboard-state">
              <h2>{translate("Loading dashboard")}</h2>
              <p>
                {translate("Retrieving projects, tasks and activity.")}
              </p>
            </section>
          )}

          {!isLoading && errorMessage && (
            <section
              className="dashboard-state dashboard-state--error"
              role="alert"
            >
              <h2>{translate("Dashboard unavailable")}</h2>
              <p>{translate(errorMessage ?? '')}</p>

              <button
                className="secondary-button"
                type="button"
                onClick={handleRetry}
              >
                {translate("Try again")}
              </button>
            </section>
          )}

          {!isLoading && summary && (
            <>
              <section
                className="dashboard-section"
                aria-labelledby="overview-heading"
              >
                <div className="dashboard-section-heading">
                  <div>
                    <p className="eyebrow">{translate("Workspace")}</p>
                    <h2 id="overview-heading">{translate("Overview")}</h2>
                  </div>
                </div>

                <div className="metrics-grid workspace-metrics">
                  <Link className="metric-card workspace-metric-link" to="/projects">
                    <span>{translate("Accessible projects")}</span>
                    <strong>{summary.projectCount}</strong>
                    <small>{translate("View projects")} <span aria-hidden="true">→</span></small>
                  </Link>
                  <Link className="metric-card workspace-metric-link" to="/tasks">
                    <span>{translate("Visible tasks")}</span>
                    <strong>{summary.taskCount}</strong>
                    <small>{translate("View tasks")} <span aria-hidden="true">→</span></small>
                  </Link>
                  <article className="metric-card">
                    <span>{translate("Completed tasks")}</span>
                    <strong>{summary.completedTaskCount}</strong>
                    <small>{translate("Of {count} visible tasks", { count: summary.taskCount })}</small>
                  </article>
                  <article className="metric-card">
                    <span>{translate("Tracked time")}</span>
                    <strong>{formatTrackedTime(summary.trackedTimeSeconds)}</strong>
                    <small>{translate("Across visible tasks")}</small>
                  </article>
                </div>
              </section>

              <section className="dashboard-section workspace-progress-panel" aria-labelledby="task-status-heading">
                <div className="dashboard-section-heading">
                  <div>
                    <p className="eyebrow">{translate("Task workflow")}</p>
                    <h2 id="task-status-heading">{translate("Tasks by status")}</h2>
                  </div>
                  <span className="workspace-progress-label">{translate("{count}% completed", { count: summary.taskCount > 0 ? Math.round(summary.completedTaskCount / summary.taskCount * 100) : 0 })}</span>
                </div>
                <div className="workspace-progress-track" aria-hidden="true">
                  {[
                    ['pending', summary.pendingTaskCount],
                    ['in-progress', summary.inProgressTaskCount],
                    ['review', summary.reviewTaskCount],
                    ['completed', summary.completedTaskCount],
                  ].map(([status, count]) => (
                    <span key={status} className={`workspace-progress-segment workspace-progress-segment--${status}`}
                      style={{ flexGrow: Number(count), flexBasis: 0 }} />
                  ))}
                </div>
                <div className="task-status-grid">
                  {[
                    { label: translate("Pending"), status: 'pending', count: summary.pendingTaskCount },
                    { label: translate("In progress"), status: 'in-progress', count: summary.inProgressTaskCount },
                    { label: translate("Review"), status: 'review', count: summary.reviewTaskCount },
                    { label: translate("Completed"), status: 'completed', count: summary.completedTaskCount },
                  ].map(({ label, status, count }) => (
                    <article key={status} className="status-summary-card">
                      <span className={getStatusClassName(status)}>{translate(label)}</span>
                      <strong>{count}</strong>
                    </article>
                  ))}
                </div>
              </section>

              <div className="dashboard-columns">
                <section
                  className="dashboard-data-panel"
                  aria-labelledby="recent-tasks-heading"
                >
                  <div className="dashboard-section-heading">
                    <div>
                      <p className="eyebrow">{translate("Latest activity")}</p>
                      <h2 id="recent-tasks-heading">
                        {translate("Recent tasks")}
                      </h2>
                    </div>
                    <Link className="workspace-item-link" to="/tasks">{translate("View all tasks")}</Link>
                  </div>

                  {summary.recentTasks.length === 0 ? (
                    <p className="dashboard-empty-state">
                      {translate("No tasks have been recorded yet.")}
                    </p>
                  ) : (
                    <ul className="dashboard-list">
                      {summary.recentTasks.map((task) => (
                        <RecentTask
                          key={task.id}
                          task={task}
                        />
                      ))}
                    </ul>
                  )}
                </section>

                <section
                  className="dashboard-data-panel"
                  aria-labelledby="upcoming-projects-heading"
                >
                  <div className="dashboard-section-heading">
                    <div>
                      <p className="eyebrow">{translate("Deadlines")}</p>
                      <h2 id="upcoming-projects-heading">
                        {translate("Upcoming projects")}
                      </h2>
                    </div>
                    <Link className="workspace-item-link" to="/projects">{translate("View all projects")}</Link>
                  </div>

                  {summary.upcomingProjects.length === 0 ? (
                    <p className="dashboard-empty-state">
                      {translate("No upcoming project deadlines.")}
                    </p>
                  ) : (
                    <ul className="dashboard-list">
                      {summary.upcomingProjects.map(
                        (project) => (
                          <UpcomingProject
                            key={project.id}
                            project={project}
                          />
                        ),
                      )}
                    </ul>
                  )}
                </section>
              </div>
              <section className="workspace-directory" aria-label={translate("Organisation totals")}>
                <p><strong>{translate("Organisation totals")}</strong> · {translate('Not limited to your projects')}</p>
                <span>{translate("Collaborators")} <strong>{summary.collaboratorCount}</strong></span>
                <span>{translate("Internal programs")} <strong>{summary.programCount}</strong> · {translate('Management UI planned')}</span>
              </section>
            </>
          )}
        </div>
      </section>
    </main>
  )
}