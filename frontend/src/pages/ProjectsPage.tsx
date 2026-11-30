import { FormDrawer } from '../components/FormDrawer'
import { translate, useLanguage, getLanguage } from '../i18n/language'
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

const dateFormatter = () => new Intl.DateTimeFormat(getLanguage(), {
  dateStyle: 'medium',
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

function formatDate(value: string | null): string {
  if (!value) {
    return translate("Not set")
  }

  return dateFormatter().format(
    new Date(`${value}T00:00:00`),
  )
}

export function ProjectsPage() {
  useLanguage()
  const { session } = useAuth()

  const [projects, setProjects] =
    useState<ProjectListItem[]>([])

  const [collaborators, setCollaborators] =
    useState<Collaborator[]>([])

  const [isCreateOpen, setIsCreateOpen] =
    useState(false)

  const [operationMessage, setOperationMessage] =
    useState<{ id: number } | null>(null)

  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] =
    useState<string | null>(null)

  const [reloadVersion, setReloadVersion] = useState(0)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [sort, setSort] = useState('name')
  const [view, setView] = useState<'cards' | 'list'>('cards')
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
            : translate("The projects could not be loaded."),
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
    setOperationMessage({ id: project.id })
  }

  return (
    <main className="page workspace-projects">
      <section className="card card--wide">
        <AppHeader
          title={translate("Projects")}
          description={translate("Find and organise the projects you can access.")}
        />

        <div
          className="projects-content"
          aria-live="polite"
        >
          {!isLoading && !errorMessage && (
            <div className="task-management-toolbar">

              <button
                className="task-action-button task-action-button--primary"
                type="button"
                onClick={() => {
                  setIsCreateOpen((current) => !current)
                  setOperationMessage(null)
                }}
              >
                {isCreateOpen
                  ? translate("Close form")
                  : translate("Create project")}
              </button>
            </div>
          )}

          {!isLoading &&
            !errorMessage &&
            isCreateOpen && (
              <FormDrawer title={translate("Create project")} onClose={() => setIsCreateOpen(false)}>
                  <ProjectForm
                mode="create"
                session={session}
                onSaved={handleProjectCreated}
                onCancel={() => {
                  setIsCreateOpen(false)
                }}
              />
                </FormDrawer>
            )}

          {operationMessage && (
            <p className="task-action-message task-action-message--success">
              {translate('Project #{id} was created.', { id: operationMessage.id })}
            </p>
          )}
          {isLoading && (
            <section className="dashboard-state">
              <h2>{translate("Loading projects")}</h2>
              <p>
                {translate("Retrieving project and manager information.")}
              </p>
            </section>
          )}

          {!isLoading && errorMessage && (
            <section
              className="dashboard-state dashboard-state--error"
              role="alert"
            >
              <h2>{translate("Projects unavailable")}</h2>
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

          {!isLoading &&
            !errorMessage &&
            projects.length === 0 && (
              <section className="dashboard-state">
                <h2>{translate("No projects found")}</h2>
                <p>
                  {translate("Projects created in the workspace will appear here.")}
                </p>
              </section>
            )}

          {!isLoading &&
            !errorMessage &&
            projects.length > 0 && (
              <>
                <section className="project-overview-strip" aria-label={translate("Project overview")}>
                  {[{ label: translate("All projects"), value: 'ALL' }, { label: translate("Planned"), value: 'PLANNED' },
                    { label: translate("In progress"), value: 'IN_PROGRESS' }, { label: translate("Completed"), value: 'COMPLETED' }]
                    .map(({ label, value }) => (
                      <button key={value} type="button" className="project-overview-item"
                        aria-label={`${translate(label)} ${value === 'ALL' ? projects.length : projects.filter((p) => p.status === value).length}`} aria-pressed={statusFilter === value} onClick={() => setStatusFilter(value)}>
                        <span>{translate(label)}</span>
                        <strong>{value === 'ALL' ? projects.length : projects.filter((p) => p.status === value).length}</strong>
                      </button>
                    ))}
                </section>
                <div className="workspace-filter-bar">
                  <label>{translate("Search projects")}
                    <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
                      placeholder={translate("Name, description or manager")} />
                  </label>
                  <label>{translate("Sort by")}
                    <select value={sort} onChange={(event) => setSort(event.target.value)}>
                      <option value="name">{translate("Name")}</option>
                      <option value="deadline">{translate("End date (earliest first)")}</option>
                    </select>
                  </label>
                  <button type="button" className="secondary-button" onClick={clearFilters}>{translate("Clear filters")}</button>
                </div>
                <div className="workspace-view-toolbar"><div className="workspace-view-toggle" role="group" aria-label={translate("Project view")}>
                  <button type="button" aria-pressed={view === "cards"} onClick={() => setView("cards")}>{translate("Cards")}</button>
                  <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>{translate("List")}</button>
                </div>
                  <p role="status">{translate(projects.length === 1 ? "Showing {count} of {total} project" : "Showing {count} of {total} projects", { count: filteredProjects.length, total: projects.length })}</p>
                </div>
                {filteredProjects.length === 0 && (
                  <section className="dashboard-state">
                    <h2>{translate("No matching projects")}</h2>
                    <p>{translate("Try a different search or clear the filters.")}</p>
                  </section>
                )}
                {view === 'list' ? <div className="project-list-scroll"><table className="project-list-table">
                  <thead><tr>{['Name','Status','Manager','End date','Task workflow'].map(label => <th key={label} scope="col">{translate(label)}</th>)}</tr></thead>
                  <tbody>{filteredProjects.map(project => {
                    const progress = taskProgress.get(project.id)
                    return <tr key={project.id}><td><Link className="workspace-item-link" to={`/projects/${project.id}`}>{project.name}</Link></td>
                      <td><span className={getStatusClassName(project.status)}>{formatStatus(project.status)}</span></td><td>{project.managerId === null ? translate('Not assigned') : project.managerName}</td><td>{formatDate(project.endDate)}</td>
                      <td>{visibleTasks === null ? translate("Task progress unavailable") : !progress?.total ? translate("No visible tasks") : <div className="project-progress"><span>{progress.completed}/{progress.total}</span><progress value={progress.completed} max={progress.total} aria-label={translate("Task completion for {name}", { name: project.name })} /></div>}</td></tr>
                  })}</tbody></table></div> : <div className="projects-grid">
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
                            {translate("Project #")}{project.id}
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
                          translate("No description has been added.")}
                      </p>

                      <dl className="project-details">
                        <div>
                          <dt>{translate("Manager")}</dt>
                          <dd>{project.managerId === null ? translate('Not assigned') : project.managerName}</dd>
                        </div>

                        <div>
                          <dt>{translate("Start date")}</dt>
                          <dd>
                            {formatDate(project.startDate)}
                          </dd>
                        </div>

                        <div>
                          <dt>{translate("End date")}</dt>
                          <dd>
                            {formatDate(project.endDate)}
                          </dd>
                        </div>
                      </dl>

                      <div className="project-progress">
                        {visibleTasks === null ? (
                          <span>{translate("Task progress unavailable")}</span>
                        ) : progress.total === 0 ? (
                          <span>{translate("No visible tasks")}</span>
                        ) : (
                          <>
                            <span>{translate("{done} of {total} visible tasks completed", { done: progress.completed, total: progress.total })}</span>
                            <progress value={progress.completed} max={progress.total} aria-label={translate("Task completion for {name}", { name: project.name })} />
                          </>
                        )}
                      </div>
                      <footer className="project-card-footer">
                        <span>
                          {translate("Project workspace")}
                        </span>

                        <Link
                          className="project-detail-link"
                          to={`/projects/${project.id}`}
                        >
                          {translate("View project")}
                        </Link>
                      </footer>
                    </article>
                    )
                  })}
                </div>}
              </>
            )}
        </div>
      </section>
    </main>
  )
}