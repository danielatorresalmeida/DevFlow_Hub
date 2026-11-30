import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { ApiClientError } from '../api/apiClient'
import { getCollaborators } from '../api/collaboratorsApi'
import { getProjects } from '../api/projectsApi'
import { getTasks } from '../api/tasksApi'
import type { Task } from '../types/task'
import { useAuth } from '../auth/useAuth'
import { AppHeader } from '../components/AppHeader'
import { ProjectForm } from '../components/ProjectForm'
import type {
  Project,
  ProjectListItem,
} from '../types/project'
import type { Collaborator } from '../types/collaborator'

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
})

function formatStatus(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((part) => (
      part.charAt(0).toUpperCase() + part.slice(1)
    ))
    .join(' ')
}

function getStatusClassName(status: string): string {
  const normalizedStatus = status
    .toLowerCase()
    .replace(/_/g, '-')

  return `status-badge status-badge--${normalizedStatus}`
}

function formatDate(value: string | null): string {
  if (!value) {
    return 'Not set'
  }

  return dateFormatter.format(
    new Date(`${value}T00:00:00`),
  )
}

export function ProjectsPage() {
  const { session } = useAuth()

  const [projects, setProjects] =
    useState<ProjectListItem[]>([])

  const [collaborators, setCollaborators] =
    useState<Collaborator[]>([])

  const [isCreateOpen, setIsCreateOpen] =
    useState(false)

  const [operationMessage, setOperationMessage] =
    useState<string | null>(null)

  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] =
    useState<string | null>(null)

  const [reloadVersion, setReloadVersion] = useState(0)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [sort, setSort] = useState('name')
  const [visibleTasks, setVisibleTasks] = useState<Task[] | null>(null)

  useEffect(() => {
    if (!session) {
      return
    }

    const currentSession = session
    const controller = new AbortController()

    async function loadProjects() {
      setIsLoading(true)
      setErrorMessage(null)
      setVisibleTasks(null)

      try {
        const [
          projectResponse,
          collaboratorResponse,
        ] = await Promise.all([
          getProjects(
            currentSession,
            controller.signal,
          ),
          getCollaborators(
            currentSession,
            controller.signal,
          ),
        ])

        const collaboratorNames = new Map(
          collaboratorResponse.map((collaborator) => [
            collaborator.id,
            collaborator.name,
          ]),
        )

        const projectItems = projectResponse.map(
          (project): ProjectListItem => ({
            ...project,
            managerName:
              project.managerId === null
                ? 'Not assigned'
                : collaboratorNames.get(
                    project.managerId,
                  ) ?? 'Not assigned',
          }),
        )

        if (controller.signal.aborted) return
        setCollaborators(collaboratorResponse)
        setProjects(projectItems)
        // Progress is optional; a task request failure must not hide projects.
        void getTasks(currentSession, controller.signal).then((tasks) => {
          if (!controller.signal.aborted) setVisibleTasks(tasks)
        }).catch(() => {
          if (!controller.signal.aborted) setVisibleTasks(null)
        })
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
            : 'The projects could not be loaded.',
        )
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false)
        }
      }
    }

    void loadProjects()

    return () => {
      controller.abort()
    }
  }, [session, reloadVersion])

  if (!session) {
    return null
  }

  const search = query.trim().toLocaleLowerCase()
  const filteredProjects = projects.filter((project) =>
    (statusFilter === 'ALL' || project.status === statusFilter) &&
    [project.name, project.description ?? '', project.managerName]
      .some((value) => value.toLocaleLowerCase().includes(search)),
  ).sort((a, b) => {
    if (sort === 'deadline') {
      if (a.endDate && !b.endDate) return -1
      if (!a.endDate && b.endDate) return 1
      if (a.endDate && b.endDate && a.endDate !== b.endDate) return a.endDate.localeCompare(b.endDate)
    }
    return a.name.localeCompare(b.name) || a.id - b.id
  })
  const taskProgress = new Map<number, { total: number; completed: number }>()
  for (const task of visibleTasks ?? []) {
    if (task.projectId === null) continue
    const counts = taskProgress.get(task.projectId) ?? { total: 0, completed: 0 }
    counts.total += 1
    if (task.status === 'COMPLETED') counts.completed += 1
    taskProgress.set(task.projectId, counts)
  }

  function clearFilters() {
    setQuery('')
    setStatusFilter('ALL')
    setSort('name')
  }

  function handleRetry() {
    setReloadVersion((current) => current + 1)
  }

  function handleProjectCreated(project: Project) {
    if (!session) {
      return
    }

    const managerName = collaborators.find(
      (collaborator) => (
        collaborator.id === project.managerId
      ),
    )?.name ?? session.collaborator.name

    setProjects((current) => [
      {
        ...project,
        managerName,
      },
      ...current,
    ])
    setIsCreateOpen(false)
    setOperationMessage(
      `Project #${project.id} was created.`,
    )
  }

  return (
    <main className="page workspace-projects">
      <section className="card card--wide">
        <AppHeader
          title="Projects"
          description="Find and organise the projects you can access."
        />

        <div
          className="projects-content"
          aria-live="polite"
        >
          {!isLoading && !errorMessage && (
            <div className="task-management-toolbar">
              <div>
                <p className="eyebrow">
                  Project management
                </p>
                <p>
                  Create a project and become its owner and
                  initial manager.
                </p>
              </div>

              <button
                className="task-action-button task-action-button--primary"
                type="button"
                onClick={() => {
                  setIsCreateOpen((current) => !current)
                  setOperationMessage(null)
                }}
              >
                {isCreateOpen
                  ? 'Close form'
                  : 'Create project'}
              </button>
            </div>
          )}

          {!isLoading &&
            !errorMessage &&
            isCreateOpen && (
              <ProjectForm
                mode="create"
                session={session}
                onSaved={handleProjectCreated}
                onCancel={() => {
                  setIsCreateOpen(false)
                }}
              />
            )}

          {operationMessage && (
            <p className="task-action-message task-action-message--success">
              {operationMessage}
            </p>
          )}
          {isLoading && (
            <section className="dashboard-state">
              <h2>Loading projects</h2>
              <p>
                Retrieving project and manager information.
              </p>
            </section>
          )}

          {!isLoading && errorMessage && (
            <section
              className="dashboard-state dashboard-state--error"
              role="alert"
            >
              <h2>Projects unavailable</h2>
              <p>{errorMessage}</p>

              <button
                className="secondary-button"
                type="button"
                onClick={handleRetry}
              >
                Try again
              </button>
            </section>
          )}

          {!isLoading &&
            !errorMessage &&
            projects.length === 0 && (
              <section className="dashboard-state">
                <h2>No projects found</h2>
                <p>
                  Projects created in the workspace will
                  appear here.
                </p>
              </section>
            )}

          {!isLoading &&
            !errorMessage &&
            projects.length > 0 && (
              <>
                <section className="project-overview-strip" aria-label="Project overview">
                  {[{ label: 'All projects', value: 'ALL' }, { label: 'Planned', value: 'PLANNED' },
                    { label: 'In progress', value: 'IN_PROGRESS' }, { label: 'Completed', value: 'COMPLETED' }]
                    .map(({ label, value }) => (
                      <button key={value} type="button" className="project-overview-item"
                        aria-label={`${label} ${value === 'ALL' ? projects.length : projects.filter((p) => p.status === value).length}`} aria-pressed={statusFilter === value} onClick={() => setStatusFilter(value)}>
                        <span>{label}</span>
                        <strong>{value === 'ALL' ? projects.length : projects.filter((p) => p.status === value).length}</strong>
                      </button>
                    ))}
                </section>
                <div className="workspace-filter-bar">
                  <label>Search projects
                    <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
                      placeholder="Name, description or manager" />
                  </label>
                  <label>Sort by
                    <select value={sort} onChange={(event) => setSort(event.target.value)}>
                      <option value="name">Name</option>
                      <option value="deadline">End date (earliest first)</option>
                    </select>
                  </label>
                  <button type="button" className="secondary-button" onClick={clearFilters}>Clear filters</button>
                </div>
                <div className="projects-summary">
                  <p role="status">Showing <strong>{filteredProjects.length}</strong> of {projects.length} projects</p>
                </div>
                {filteredProjects.length === 0 && (
                  <section className="dashboard-state">
                    <h2>No matching projects</h2>
                    <p>Try a different search or clear the filters.</p>
                  </section>
                )}
                <div className="projects-grid">
                  {filteredProjects.map((project) => {
                    const progress = taskProgress.get(project.id) ?? { total: 0, completed: 0 }
                    return (
                    <article
                      className="project-card"
                      key={project.id}
                    >
                      <header className="project-card-header">
                        <div>
                          <span className="project-reference">
                            Project #{project.id}
                          </span>

                          <h2><Link className="workspace-item-link" to={`/projects/${project.id}`}>{project.name}</Link></h2>
                        </div>

                        <span
                          className={getStatusClassName(
                            project.status,
                          )}
                        >
                          {formatStatus(project.status)}
                        </span>
                      </header>

                      <p className="project-description">
                        {project.description?.trim() ||
                          'No description has been added.'}
                      </p>

                      <dl className="project-details">
                        <div>
                          <dt>Manager</dt>
                          <dd>{project.managerName}</dd>
                        </div>

                        <div>
                          <dt>Start date</dt>
                          <dd>
                            {formatDate(project.startDate)}
                          </dd>
                        </div>

                        <div>
                          <dt>End date</dt>
                          <dd>
                            {formatDate(project.endDate)}
                          </dd>
                        </div>
                      </dl>

                      <div className="project-progress">
                        {visibleTasks === null ? (
                          <span>Task progress unavailable</span>
                        ) : progress.total === 0 ? (
                          <span>No visible tasks</span>
                        ) : (
                          <>
                            <span>{progress.completed} of {progress.total} visible tasks completed</span>
                            <progress value={progress.completed} max={progress.total} aria-label={`Task completion for ${project.name}`} />
                          </>
                        )}
                      </div>
                      <footer className="project-card-footer">
                        <span>
                          Project workspace
                        </span>

                        <Link
                          className="project-detail-link"
                          to={`/projects/${project.id}`}
                        >
                          View project
                        </Link>
                      </footer>
                    </article>
                    )
                  })}
                </div>
              </>
            )}
        </div>
      </section>
    </main>
  )
}