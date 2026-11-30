import { FormDrawer } from '../components/FormDrawer'
import { translate, useLanguage, getLanguage } from '../i18n/language'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ApiClientError } from '../api/apiClient'
import { getCollaborators } from '../api/collaboratorsApi'
import { getProjects } from '../api/projectsApi'
import { changeTaskStatus, getTasks } from '../api/tasksApi'
import { getProjectMembers } from '../api/projectMembershipsApi'
import type { ProjectMembershipRole } from '../types/projectMembership'
import { useAuth } from '../auth/useAuth'
import { dateKey, isOverdue, parseDate } from '../utils/calendar'
import { AppHeader } from '../components/AppHeader'
import { TaskForm } from '../components/TaskForm'
import type { Collaborator } from '../types/collaborator'
import type { Project } from '../types/project'
import type { Task, TaskListItem, TaskStatus } from '../types/task'

const dateTimeFormatter = () => new Intl.DateTimeFormat(getLanguage(), {
    dateStyle: 'medium',
    timeStyle: 'short',
  })

function formatLabel(value: string): string {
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

function getPriorityClassName(priority: string): string {
  return `priority-badge priority-badge--${priority.toLowerCase()}`
}

function formatDateTime(value: string | null): string {
  if (!value) {
    return translate("Not set")
  }

  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    return translate("Not set")
  }

  return dateTimeFormatter().format(date)
}

function formatDuration(totalSeconds: number): string {
  const safeSeconds = Math.max(
    0,
    Math.floor(totalSeconds),
  )

  const hours = Math.floor(safeSeconds / 3600)
  const minutes = Math.floor(
    (safeSeconds % 3600) / 60,
  )
  const seconds = safeSeconds % 60

  if (hours > 0) {
    return `${hours}h ${minutes}m`
  }

  if (minutes > 0) {
    return `${minutes}m ${seconds}s`
  }

  return `${seconds}s`
}

function getDisplayedTime(
  task: TaskListItem,
  currentTime: number,
): number {
  if (!task.timerActive || !task.timerStartedAt) {
    return task.totalTimeSeconds
  }

  const startedAt = new Date(
    task.timerStartedAt,
  ).getTime()

  if (Number.isNaN(startedAt)) {
    return task.totalTimeSeconds
  }

  const currentSessionSeconds = Math.max(
    0,
    Math.floor((currentTime - startedAt) / 1000),
  )

  return task.totalTimeSeconds + currentSessionSeconds
}

function createTaskListItem(
  task: Task,
  projectNames: Map<number, string>,
  collaboratorNames: Map<number, string>,
): TaskListItem {
  return {
    ...task,
    projectName:
      task.projectId === null
        ? 'No project'
        : projectNames.get(task.projectId) ??
          'Unknown project',
    assigneeName:
      task.assigneeId === null
        ? 'Not assigned'
        : collaboratorNames.get(task.assigneeId) ??
          'Unknown collaborator',
  }
}

const boardStatuses: TaskStatus[] = ['PENDING', 'IN_PROGRESS', 'REVIEW', 'COMPLETED']

export function TasksPage() {
  useLanguage()
  const { session } = useAuth()

  const [tasks, setTasks] = useState<TaskListItem[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [collaborators, setCollaborators] = useState<
    Collaborator[]
  >([])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] =
    useState<string | null>(null)
  const [reloadVersion, setReloadVersion] = useState(0)
  const [currentTime, setCurrentTime] = useState(
    () => Date.now(),
  )
  const [isCreateOpen, setIsCreateOpen] =
    useState(false)
  const [defaultStatus, setDefaultStatus] = useState<TaskStatus>('PENDING')
  const [operationMessage, setOperationMessage] =
    useState<{ id: number; status?: TaskStatus } | null>(null)

  const [view, setView] = useState<'list' | 'board'>('board')
  const [query, setQuery] = useState('')
  const [projectFilter, setProjectFilter] = useState('all')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const [membershipRoles, setMembershipRoles] = useState<Map<number, ProjectMembershipRole>>(new Map())
  const [movingId, setMovingId] = useState<number | null>(null)
  const [moveError, setMoveError] = useState<string | null>(null)
  const [draggedId, setDraggedId] = useState<number | null>(null)
  const moving = useRef(false)

  const projectNames = useMemo(
    () => new Map(
      projects.map((project) => [
        project.id,
        project.name,
      ]),
    ),
    [projects],
  )

  const collaboratorNames = useMemo(
    () => new Map(
      collaborators.map((collaborator) => [
        collaborator.id,
        collaborator.name,
      ]),
    ),
    [collaborators],
  )

  useEffect(() => {
    if (!session) {
      return
    }

    const currentSession = session
    const controller = new AbortController()

    async function loadTasks() {
      setIsLoading(true)
      setErrorMessage(null)
      setMembershipRoles(new Map())

      try {
        const [
          taskResponse,
          projectResponse,
          collaboratorResponse,
        ] = await Promise.all([
          getTasks(
            currentSession,
            controller.signal,
          ),
          getProjects(
            currentSession,
            controller.signal,
          ),
          getCollaborators(
            currentSession,
            controller.signal,
          ),
        ])

        const nextProjectNames = new Map(
          projectResponse.map((project) => [
            project.id,
            project.name,
          ]),
        )

        const nextCollaboratorNames = new Map(
          collaboratorResponse.map((collaborator) => [
            collaborator.id,
            collaborator.name,
          ]),
        )

        if (controller.signal.aborted) return
        setProjects(projectResponse)
        // Fail closed for a project if membership cannot be loaded.
        void Promise.allSettled(projectResponse.map(async (project) => {
          const members = await getProjectMembers(project.id, currentSession, controller.signal)
          return [project.id, members.find((member) => member.collaboratorId === currentSession.collaborator.id && member.status === 'ACTIVE')?.role] as const
        })).then((results) => {
          if (controller.signal.aborted) return
          const roles = new Map<number, ProjectMembershipRole>()
          for (const result of results) {
            if (result.status === 'fulfilled' && result.value[1]) roles.set(result.value[0], result.value[1])
          }
          setMembershipRoles(roles)
        })
        setCollaborators(collaboratorResponse)
        setTasks(
          taskResponse.map((task) => (
            createTaskListItem(
              task,
              nextProjectNames,
              nextCollaboratorNames,
            )
          )),
        )
        setCurrentTime(Date.now())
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
            : translate("The tasks could not be loaded."),
        )
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false)
        }
      }
    }

    void loadTasks()

    return () => {
      controller.abort()
    }
  }, [session, reloadVersion])

  useEffect(() => {
    const hasActiveTimer = tasks.some(
      (task) => (
        task.timerActive &&
        task.timerStartedAt !== null
      ),
    )

    if (!hasActiveTimer) {
      return
    }

    const intervalId = window.setInterval(() => {
      setCurrentTime(Date.now())
    }, 1000)

    return () => {
      window.clearInterval(intervalId)
    }
  }, [tasks])

  if (!session) {
    return null
  }

  const activeTimerCount = tasks.filter(
    (task) => task.timerActive,
  ).length

  const filteredTasks = tasks.filter((task) =>
    (projectFilter === 'all' || (projectFilter === 'personal' ? task.projectId === null : String(task.projectId) === projectFilter)) &&
    (priorityFilter === 'all' || task.priority === priorityFilter) &&
    [task.title, task.description ?? '', task.projectName, task.assigneeName]
      .some((value) => value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())),
  )

  function canMove(task: TaskListItem): boolean {
    if (!session || task.timerActive) return false
    const own = task.assigneeId === session.collaborator.id
    if (task.projectId === null) return own
    const role = membershipRoles.get(task.projectId)
    return role === 'OWNER' || role === 'MANAGER' || (role === 'CONTRIBUTOR' && own)
  }

  async function moveTask(task: TaskListItem, status: TaskStatus) {
    if (!session || moving.current || !canMove(task) || task.status === status) return
    moving.current = true
    setMovingId(task.id)
    setMoveError(null)
    setOperationMessage(null)
    try {
      const updated = await changeTaskStatus(task.id, status, session)
      setTasks((current) => current.map((item) => item.id === updated.id
        ? createTaskListItem(updated, projectNames, collaboratorNames) : item))
      setOperationMessage({ id: updated.id, status: updated.status })
    } catch (error) {
      setMoveError(error instanceof Error ? error.message : translate("The task could not be moved."))
      if (error instanceof ApiClientError && (error.status === 403 || error.status === 404)) {
        setReloadVersion((current) => current + 1)
      }
    } finally {
      moving.current = false
      setMovingId(null)
      setDraggedId(null)
    }
  }

  function handleRetry() {
    setReloadVersion((current) => current + 1)
  }

  function handleTaskCreated(task: Task) {
    const item = createTaskListItem(
      task,
      projectNames,
      collaboratorNames,
    )

    setTasks((current) => [item, ...current])
    setIsCreateOpen(false)
    setOperationMessage({ id: task.id })
    setCurrentTime(Date.now())
  }

  return (
    <main className="page workspace-tasks">
      <section className="card card--wide">
        <AppHeader
          title={translate("Tasks")}
          description={translate("Review tasks, assignments, priorities and tracked time.")}
        />

        <div
          className="tasks-content"
          aria-live="polite"
        >
          {!isLoading && !errorMessage && (
            <div className="task-management-toolbar">

              <button
                className="task-action-button task-action-button--primary"
                type="button"
                onClick={() => {
                  setDefaultStatus('PENDING')
                  setIsCreateOpen((current) => !current)
                  setOperationMessage(null)
                }}
              >
                {isCreateOpen
                  ? translate("Close form")
                  : translate("Create task")}
              </button>
            </div>
          )}

          {!isLoading &&
            !errorMessage &&
            isCreateOpen && (
              <FormDrawer title={translate("Create task")} onClose={() => setIsCreateOpen(false)}>
                  <TaskForm
                mode="create"
                session={session}
                projects={projects}
                defaultStatus={defaultStatus}
                defaultProjectId={projectFilter !== 'all' && projectFilter !== 'personal' && ['OWNER','MANAGER','CONTRIBUTOR'].includes(membershipRoles.get(Number(projectFilter)) ?? '') ? Number(projectFilter) : undefined}
                onSaved={handleTaskCreated}
                onCancel={() => {
                  setIsCreateOpen(false)
                }}
              />
                </FormDrawer>
            )}

          {moveError && <p className="form-error" role="alert">{translate(moveError ?? '')}</p>}
          {operationMessage && (
            <p className="task-action-message task-action-message--success">
              {operationMessage.status
                ? translate('Task #{id} moved to {status}.', { id: operationMessage.id, status: formatLabel(operationMessage.status) })
                : translate('Task #{id} was created.', { id: operationMessage.id })}
            </p>
          )}

          {isLoading && (
            <section className="dashboard-state">
              <h2>{translate("Loading tasks")}</h2>
              <p>
                {translate("Retrieving tasks, projects and assignees.")}
              </p>
            </section>
          )}

          {!isLoading && errorMessage && (
            <section
              className="dashboard-state dashboard-state--error"
              role="alert"
            >
              <h2>{translate("Tasks unavailable")}</h2>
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
            tasks.length === 0 && (
              <section className="dashboard-state">
                <h2>{translate("No tasks found")}</h2>
                <p>
                  {translate("Create the first task using the form above.")}
                </p>
              </section>
            )}

          {!isLoading &&
            !errorMessage &&
            tasks.length > 0 && (
              <>
                <div className="workspace-filter-bar">
                  <label>{translate("Search tasks")}
                    <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={translate("Title, project or assignee")} />
                  </label>
                  <label>{translate("Project")}
                    <select value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}>
                      <option value="all">{translate("All projects")}</option>
                      <option value="personal">{translate("Standalone tasks")}</option>
                      {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                    </select>
                  </label>
                  <label>{translate("Priority")}
                    <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}>
                      <option value="all">{translate("All priorities")}</option>
                      <option value="HIGH">{translate("High")}</option><option value="MEDIUM">{translate("Medium")}</option><option value="LOW">{translate("Low")}</option>
                    </select>
                  </label>
                  <button type="button" className="secondary-button" onClick={() => {
                    setQuery(''); setProjectFilter('all'); setPriorityFilter('all')
                  }}>{translate("Clear filters")}</button>
                </div>
                <div className="workspace-view-toolbar">
                  <div className="workspace-view-toggle" role="group" aria-label={translate("Task view")}>
                    <button type="button" aria-pressed={view === 'board'} onClick={() => setView('board')}>{translate("Board")}</button>
                    <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>{translate("List")}</button>
                  </div>
                  <p role="status">{translate(tasks.length === 1 ? "Showing {count} of {total} task" : "Showing {count} of {total} tasks", { count: filteredTasks.length, total: tasks.length })}</p>
                </div>
                <div className="tasks-summary">
                  <p>
                    <strong>{tasks.length}</strong>{' '}
                    {translate(tasks.length === 1 ? 'task' : 'tasks')}
                  </p>

                  <p>
                    {translate(activeTimerCount === 1 ? '{count} active timer' : '{count} active timers', { count: activeTimerCount })}
                  </p>
                </div>

                {filteredTasks.length === 0 && <section className="dashboard-state"><h2>{translate("No matching tasks")}</h2><p>{translate("Change or clear your filters.")}</p></section>}
                {view === 'board' ? (
                  <div className="kanban-board" aria-label={translate("Task board")}>
                    {boardStatuses.map((status) => {
                      const columnTasks = filteredTasks.filter((task) => task.status === status)
                      return (
                        <section key={status} className={`kanban-column kanban-column--${status.toLowerCase().replace(/_/g, '-')}`}
                          aria-label={formatLabel(status)}
                          onDragOver={(event) => {
                            if (draggedId !== null && movingId === null) event.preventDefault()
                          }}
                          onDrop={(event) => {
                            event.preventDefault()
                            const task = tasks.find((item) => item.id === draggedId)
                            if (task) void moveTask(task, status)
                            setDraggedId(null)
                          }}>
                          <h2>{formatLabel(status)} <span>{columnTasks.length}</span></h2>
                          {columnTasks.length === 0 && <p className="kanban-empty">{translate("No tasks")}</p>}
                          {columnTasks.map((task) => (
                            <article key={task.id} className="kanban-card" draggable={canMove(task) && movingId === null}
                              onDragStart={(event) => {
                                if (!canMove(task) || moving.current) { event.preventDefault(); return }
                                setDraggedId(task.id)
                                event.dataTransfer.setData('text/plain', String(task.id))
                                event.dataTransfer.effectAllowed = 'move'
                              }}
                              onDragEnd={() => setDraggedId(null)}>
                              <Link className="workspace-item-link" to={`/tasks/${task.id}`}>{task.title}</Link>
                              <span className={getPriorityClassName(task.priority)}>{formatLabel(task.priority)}</span>
                              <p>{task.projectId === null ? translate('No project') : projectNames.get(task.projectId) ?? translate('Unknown project')} · {task.assigneeId === null ? translate('Not assigned') : collaboratorNames.get(task.assigneeId) ?? translate('Unknown collaborator')}</p>
                              <p>{task.timerActive ? translate("Timer running · ") : ''}{formatDuration(getDisplayedTime(task, currentTime))}</p>
                              {task.dueDate && <p>{translate('Due {date}', { date: new Intl.DateTimeFormat(getLanguage(), { dateStyle: 'medium' }).format(parseDate(task.dueDate)) })}{isOverdue(task, dateKey(new Date())) ? ` · ${translate('Overdue')}` : ''}</p>}
                              {canMove(task) ? (
                                <label className="kanban-move">{translate("Move to")}
                                  <select aria-label={translate("Move {title}", { title: task.title })} value={task.status} disabled={movingId !== null}
                                    onChange={(event) => void moveTask(task, event.target.value as TaskStatus)}>
                                    {boardStatuses.map((option) => <option key={option} value={option}>{formatLabel(option)}</option>)}
                                  </select>
                                </label>
                              ) : (
                                <small>{task.timerActive ? translate("Pause timer before moving") : translate("Read-only or access not confirmed")}</small>
                              )}
                              {movingId === task.id && <small role="status">{translate("Saving…")}</small>}
                            </article>
                          ))}
                          <button type="button" className="kanban-add" aria-label={translate("Add task in {status}", { status: formatLabel(status) })} disabled={isCreateOpen} onClick={() => { setDefaultStatus(status); setIsCreateOpen(true); setOperationMessage(null); window.scrollTo({ top: 0, behavior: "auto" }) }}>+ {translate("New task")}</button>
                        </section>
                      )
                    })}
                  </div>
                ) : (
                <div className="tasks-grid">
                  {filteredTasks.map((task) => (
                    <article
                      className="task-card"
                      key={task.id}
                    >
                      <header className="task-card-header">
                        <div>
                          <span className="task-reference">
                            {translate("Task #")}{task.id}
                          </span>

                          <h2>{task.title}</h2>
                        </div>

                        <div className="task-card-badges">
                          <span
                            className={getStatusClassName(
                              task.status,
                            )}
                          >
                            {formatLabel(task.status)}
                          </span>

                          <span
                            className={getPriorityClassName(
                              task.priority,
                            )}
                          >
                            {formatLabel(task.priority)}
                          </span>
                        </div>
                      </header>

                      <p className="task-description">
                        {task.description?.trim() ||
                          translate("No description has been added.")}
                      </p>

                      {task.timerActive && (
                        <div className="timer-indicator">
                          <span
                            className="timer-indicator-dot"
                            aria-hidden="true"
                          />
                          {translate("Timer currently running")}
                        </div>
                      )}

                      <dl className="task-details">
                        <div>
                          <dt>{translate("Project")}</dt>
                          <dd>{task.projectId === null ? translate('No project') : projectNames.get(task.projectId) ?? translate('Unknown project')}</dd>
                        </div>

                        <div>
                          <dt>{translate("Assignee")}</dt>
                          <dd>{task.assigneeId === null ? translate('Not assigned') : collaboratorNames.get(task.assigneeId) ?? translate('Unknown collaborator')}</dd>
                        </div>

                        <div>
                          <dt>{translate("Tracked time")}</dt>
                          <dd>
                            {formatDuration(
                              getDisplayedTime(
                                task,
                                currentTime,
                              ),
                            )}
                          </dd>
                        </div>

                        <div>
                          <dt>{translate("Last updated")}</dt>
                          <dd>
                            {formatDateTime(task.updatedAt)}
                          </dd>
                        </div>
                      </dl>

                      <footer className="task-card-footer">
                        <span>
                          {translate("Created")}{' '}
                          {formatDateTime(task.createdAt)}
                        </span>

                        <Link
                          className="task-detail-link"
                          to={`/tasks/${task.id}`}
                        >
                          {translate("View task")}
                        </Link>
                      </footer>
                    </article>
                  ))}
                </div>
                )}
              </>
            )}
        </div>
      </section>
    </main>
  )
}
