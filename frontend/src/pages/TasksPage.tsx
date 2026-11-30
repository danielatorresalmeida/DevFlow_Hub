import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ApiClientError } from '../api/apiClient'
import { getCollaborators } from '../api/collaboratorsApi'
import { getProjects } from '../api/projectsApi'
import { changeTaskStatus, getTasks } from '../api/tasksApi'
import { getProjectMembers } from '../api/projectMembershipsApi'
import type { ProjectMembershipRole } from '../types/projectMembership'
import { useAuth } from '../auth/useAuth'
import { dateKey, isOverdue } from '../utils/calendar'
import { AppHeader } from '../components/AppHeader'
import { TaskForm } from '../components/TaskForm'
import type { Collaborator } from '../types/collaborator'
import type { Project } from '../types/project'
import type { Task, TaskListItem, TaskStatus } from '../types/task'

const dateTimeFormatter = new Intl.DateTimeFormat(
  undefined,
  {
    dateStyle: 'medium',
    timeStyle: 'short',
  },
)

function formatLabel(value: string): string {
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

function getPriorityClassName(priority: string): string {
  return `priority-badge priority-badge--${priority.toLowerCase()}`
}

function formatDateTime(value: string | null): string {
  if (!value) {
    return 'Not set'
  }

  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    return 'Not set'
  }

  return dateTimeFormatter.format(date)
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
  const [operationMessage, setOperationMessage] =
    useState<string | null>(null)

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
            : 'The tasks could not be loaded.',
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
      setOperationMessage(`Task #${updated.id} moved to ${formatLabel(updated.status)}.`)
    } catch (error) {
      setMoveError(error instanceof Error ? error.message : 'The task could not be moved.')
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
    setOperationMessage(
      `Task #${task.id} was created.`,
    )
    setCurrentTime(Date.now())
  }

  return (
    <main className="page workspace-tasks">
      <section className="card card--wide">
        <AppHeader
          title="Tasks"
          description="Review tasks, assignments, priorities and tracked time."
        />

        <div
          className="tasks-content"
          aria-live="polite"
        >
          {!isLoading && !errorMessage && (
            <div className="task-management-toolbar">
              <div>
                <p className="eyebrow">
                  Task management
                </p>
                <p>
                  Create personal tasks or assign work
                  inside projects you can contribute to.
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
                  : 'Create task'}
              </button>
            </div>
          )}

          {!isLoading &&
            !errorMessage &&
            isCreateOpen && (
              <TaskForm
                mode="create"
                session={session}
                projects={projects}
                onSaved={handleTaskCreated}
                onCancel={() => {
                  setIsCreateOpen(false)
                }}
              />
            )}

          {moveError && <p className="form-error" role="alert">{moveError}</p>}
          {operationMessage && (
            <p className="task-action-message task-action-message--success">
              {operationMessage}
            </p>
          )}

          {isLoading && (
            <section className="dashboard-state">
              <h2>Loading tasks</h2>
              <p>
                Retrieving tasks, projects and assignees.
              </p>
            </section>
          )}

          {!isLoading && errorMessage && (
            <section
              className="dashboard-state dashboard-state--error"
              role="alert"
            >
              <h2>Tasks unavailable</h2>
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
            tasks.length === 0 && (
              <section className="dashboard-state">
                <h2>No tasks found</h2>
                <p>
                  Create the first task using the form
                  above.
                </p>
              </section>
            )}

          {!isLoading &&
            !errorMessage &&
            tasks.length > 0 && (
              <>
                <div className="workspace-filter-bar">
                  <label>Search tasks
                    <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Title, project or assignee" />
                  </label>
                  <label>Project
                    <select value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}>
                      <option value="all">All projects</option>
                      <option value="personal">Standalone tasks</option>
                      {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                    </select>
                  </label>
                  <label>Priority
                    <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}>
                      <option value="all">All priorities</option>
                      <option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option>
                    </select>
                  </label>
                  <button type="button" className="secondary-button" onClick={() => {
                    setQuery(''); setProjectFilter('all'); setPriorityFilter('all')
                  }}>Clear filters</button>
                </div>
                <div className="workspace-view-toolbar">
                  <div className="workspace-view-toggle" role="group" aria-label="Task view">
                    <button type="button" aria-pressed={view === 'board'} onClick={() => setView('board')}>Board</button>
                    <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>List</button>
                  </div>
                  <p role="status">Showing {filteredTasks.length} of {tasks.length} tasks</p>
                </div>
                <div className="tasks-summary">
                  <p>
                    <strong>{tasks.length}</strong>{' '}
                    {tasks.length === 1 ? 'task' : 'tasks'}
                  </p>

                  <p>
                    <strong>{activeTimerCount}</strong>{' '}
                    active{' '}
                    {activeTimerCount === 1
                      ? 'timer'
                      : 'timers'}
                  </p>
                </div>

                {filteredTasks.length === 0 && <section className="dashboard-state"><h2>No matching tasks</h2><p>Change or clear your filters.</p></section>}
                {view === 'board' ? (
                  <div className="kanban-board" aria-label="Task board">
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
                          {columnTasks.length === 0 && <p className="kanban-empty">No tasks</p>}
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
                              <p>{task.projectName} · {task.assigneeName}</p>
                              <p>{task.timerActive ? 'Timer running · ' : ''}{formatDuration(getDisplayedTime(task, currentTime))}</p>
                              {task.dueDate && <p>Due {task.dueDate}{isOverdue(task, dateKey(new Date())) ? ' · Overdue' : ''}</p>}
                              {canMove(task) ? (
                                <label className="kanban-move">Move to
                                  <select aria-label={`Move ${task.title}`} value={task.status} disabled={movingId !== null}
                                    onChange={(event) => void moveTask(task, event.target.value as TaskStatus)}>
                                    {boardStatuses.map((option) => <option key={option} value={option}>{formatLabel(option)}</option>)}
                                  </select>
                                </label>
                              ) : (
                                <small>{task.timerActive ? 'Pause timer before moving' : 'Read-only or access not confirmed'}</small>
                              )}
                              {movingId === task.id && <small role="status">Saving…</small>}
                            </article>
                          ))}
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
                            Task #{task.id}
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
                          'No description has been added.'}
                      </p>

                      {task.timerActive && (
                        <div className="timer-indicator">
                          <span
                            className="timer-indicator-dot"
                            aria-hidden="true"
                          />
                          Timer currently running
                        </div>
                      )}

                      <dl className="task-details">
                        <div>
                          <dt>Project</dt>
                          <dd>{task.projectName}</dd>
                        </div>

                        <div>
                          <dt>Assignee</dt>
                          <dd>{task.assigneeName}</dd>
                        </div>

                        <div>
                          <dt>Tracked time</dt>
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
                          <dt>Last updated</dt>
                          <dd>
                            {formatDateTime(task.updatedAt)}
                          </dd>
                        </div>
                      </dl>

                      <footer className="task-card-footer">
                        <span>
                          Created{' '}
                          {formatDateTime(task.createdAt)}
                        </span>

                        <Link
                          className="task-detail-link"
                          to={`/tasks/${task.id}`}
                        >
                          View task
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
