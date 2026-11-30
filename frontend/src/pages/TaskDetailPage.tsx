import { FormDrawer } from '../components/FormDrawer'
import { translate, useLanguage, getLanguage } from '../i18n/language'
import { useEffect, useState } from 'react'
import {
  Link,
  useNavigate,
  useParams,
} from 'react-router'
import { ApiClientError } from '../api/apiClient'
import { getCollaborators } from '../api/collaboratorsApi'
import { getProjects } from '../api/projectsApi'
import { getProjectMembers } from '../api/projectMembershipsApi'
import type { ProjectMembershipRole } from '../types/projectMembership'
import {
  completeTask,
  deleteTask,
  getTaskById,
  pauseTaskTimer,
  resumeTaskTimer,
  startTaskTimer,
} from '../api/tasksApi'
import { useAuth } from '../auth/useAuth'
import { parseDate } from '../utils/calendar'
import { AppHeader } from '../components/AppHeader'
import { DocumentsPanel } from '../components/DocumentsPanel'
import { TaskForm } from '../components/TaskForm'
import type { Collaborator } from '../types/collaborator'
import type { Project } from '../types/project'
import type { Task } from '../types/task'

type TaskAction =
  | 'start'
  | 'pause'
  | 'resume'
  | 'complete'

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
    return `${hours}h ${minutes}m ${seconds}s`
  }

  if (minutes > 0) {
    return `${minutes}m ${seconds}s`
  }

  return `${seconds}s`
}

function getDisplayedTime(
  task: Task,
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

function getTimerStatus(task: Task): string {
  if (task.timerActive) {
    return translate("Running")
  }

  if (task.status === 'COMPLETED') {
    return translate("Completed")
  }

  return translate("Not running")
}

function resolveProjectName(
  task: Task,
  projects: Project[],
): string {
  if (task.projectId === null) {
    return 'No project'
  }

  return projects.find(
    (project) => project.id === task.projectId,
  )?.name ?? 'Unknown project'
}

function resolveAssigneeName(
  task: Task,
  collaborators: Collaborator[],
): string {
  if (task.assigneeId === null) {
    return 'Not assigned'
  }

  return collaborators.find(
    (collaborator) => (
      collaborator.id === task.assigneeId
    ),
  )?.name ?? 'Unknown collaborator'
}

export function TaskDetailPage() {
  useLanguage()
  const { session } = useAuth()
  const navigate = useNavigate()
  const { taskId: taskIdParameter } = useParams()

  const taskId = Number(taskIdParameter)
  const hasValidTaskId =
    Number.isSafeInteger(taskId) && taskId > 0

  const [projectRole, setProjectRole] = useState<ProjectMembershipRole | null>(null)
  const [task, setTask] = useState<Task | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [collaborators, setCollaborators] = useState<
    Collaborator[]
  >([])
  const [projectName, setProjectName] =
    useState('No project')
  const [assigneeName, setAssigneeName] =
    useState('Not assigned')

  const [isLoading, setIsLoading] = useState(true)
  const [isNotFound, setIsNotFound] = useState(false)
  const [errorMessage, setErrorMessage] =
    useState<string | null>(null)

  const [reloadVersion, setReloadVersion] = useState(0)
  const [currentTime, setCurrentTime] = useState(
    () => Date.now(),
  )

  const [activeAction, setActiveAction] =
    useState<TaskAction | null>(null)
  const [isEditing, setIsEditing] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const [actionMessage, setActionMessage] =
    useState<string | null>(null)

  const [actionError, setActionError] =
    useState<string | null>(null)

  useEffect(() => {
    if (!session || !hasValidTaskId) {
      return
    }

    const currentSession = session
    const controller = new AbortController()

    async function loadTaskDetail() {
      setIsLoading(true)
      setProjectRole(null)
      setIsEditing(false)
      setIsNotFound(false)
      setErrorMessage(null)
      setActionMessage(null)
      setActionError(null)

      try {
        const [
          taskResponse,
          projectResponse,
          collaboratorResponse,
        ] = await Promise.all([
          getTaskById(
            taskId,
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

        if (controller.signal.aborted) return
        setTask(taskResponse)
        if (taskResponse.projectId !== null) {
          try {
            const members = await getProjectMembers(taskResponse.projectId, currentSession, controller.signal)
            if (controller.signal.aborted) return
            setProjectRole(members.find(member => member.collaboratorId === currentSession.collaborator.id && member.status === 'ACTIVE')?.role ?? null)
          } catch {
            if (controller.signal.aborted) return
            setProjectRole(null)
          }
        }
        setProjects(projectResponse)
        setCollaborators(collaboratorResponse)
        setProjectName(
          resolveProjectName(
            taskResponse,
            projectResponse,
          ),
        )
        setAssigneeName(
          resolveAssigneeName(
            taskResponse,
            collaboratorResponse,
          ),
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

        if (
          error instanceof ApiClientError &&
          error.status === 404
        ) {
          setTask(null)
          setIsNotFound(true)
          return
        }

        setErrorMessage(
          error instanceof Error
            ? error.message
            : translate("The task detail could not be loaded."),
        )
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false)
        }
      }
    }

    void loadTaskDetail()

    return () => {
      controller.abort()
    }
  }, [
    hasValidTaskId,
    reloadVersion,
    session,
    taskId,
  ])

  useEffect(() => {
    if (
      !task?.timerActive ||
      task.timerStartedAt === null
    ) {
      return
    }

    const intervalId = window.setInterval(() => {
      setCurrentTime(Date.now())
    }, 1000)

    return () => {
      window.clearInterval(intervalId)
    }
  }, [task])

  if (!session) {
    return null
  }

  const ownTask = task?.assigneeId === session.collaborator.id
  const canManage = Boolean(task && (task.projectId === null ? ownTask : projectRole === 'OWNER' || projectRole === 'MANAGER' || (projectRole === 'CONTRIBUTOR' && ownTask)))
  const canTrack = Boolean(task && ownTask && (task.projectId === null || (projectRole !== null && projectRole !== 'VIEWER')))

  function handleRetry() {
    setReloadVersion((current) => current + 1)
  }

  function handleTaskSaved(updatedTask: Task) {
    if (task?.projectId !== updatedTask.projectId) {
      setProjectRole(null)
      setReloadVersion(current => current + 1)
    }
    setTask(updatedTask)
    setProjectName(
      resolveProjectName(updatedTask, projects),
    )
    setAssigneeName(
      resolveAssigneeName(
        updatedTask,
        collaborators,
      ),
    )
    setCurrentTime(Date.now())
    setIsEditing(false)
    setActionError(null)
    setActionMessage('The task was updated.')
  }

  async function handleDelete(): Promise<void> {
    if (!task || !session || isDeleting || !canManage) {
      return
    }

    const confirmed = window.confirm(
      translate('Delete task #{id}? This action cannot be undone.', { id: task.id }),
    )

    if (!confirmed) {
      return
    }

    setIsDeleting(true)
    setActionMessage(null)
    setActionError(null)

    try {
      await deleteTask(task.id, session)
      navigate('/tasks', { replace: true })
    } catch (error) {
      if (
        error instanceof ApiClientError &&
        error.status === 401
      ) {
        return
      }

      setActionError(
        error instanceof Error
          ? error.message
          : translate("The task could not be deleted."),
      )
    } finally {
      setIsDeleting(false)
    }
  }

  async function runTaskAction(
    action: TaskAction,
  ): Promise<void> {
    if (!session || !task || !canTrack) {
      return
    }

    setActiveAction(action)
    setActionMessage(null)
    setActionError(null)

    try {
      let updatedTask: Task

      switch (action) {
        case 'start':
          updatedTask = await startTaskTimer(
            task.id,
            session,
          )
          break

        case 'pause':
          updatedTask = await pauseTaskTimer(
            task.id,
            session,
          )
          break

        case 'resume':
          updatedTask = await resumeTaskTimer(
            task.id,
            session,
          )
          break

        case 'complete':
          updatedTask = await completeTask(
            task.id,
            session,
          )
          break
      }

      setTask(updatedTask)
      setCurrentTime(Date.now())

      const successMessages: Record<
        TaskAction,
        string
      > = {
        start: translate("The timer was started."),
        pause: translate("The timer was paused."),
        resume: translate("The timer was resumed."),
        complete: translate("The task was completed."),
      }

      setActionMessage(successMessages[action])
    } catch (error) {
      if (
        error instanceof ApiClientError &&
        error.status === 401
      ) {
        return
      }

      setActionError(
        error instanceof Error
          ? error.message
          : translate("The task could not be updated."),
      )
    } finally {
      setActiveAction(null)
    }
  }

  function handleStartOrResume(): void {
    if (!task) {
      return
    }

    const shouldResume =
      task.status === 'IN_PROGRESS' ||
      task.totalTimeSeconds > 0

    void runTaskAction(
      shouldResume ? 'resume' : 'start',
    )
  }

  function handlePause(): void {
    void runTaskAction('pause')
  }

  function handleComplete(): void {
    if (!task) {
      return
    }

    const confirmed = window.confirm(
      translate('Complete this task? A completed task cannot restart its timer.'),
    )

    if (!confirmed) {
      return
    }

    void runTaskAction('complete')
  }

  const isActionRunning =
    activeAction !== null || isDeleting

  const shouldResume =
    task !== null &&
    !task.timerActive &&
    task.status !== 'COMPLETED' &&
    (
      task.status === 'IN_PROGRESS' ||
      task.totalTimeSeconds > 0
    )

  return (
    <main className="page">
      <section className="card card--wide">
        <AppHeader
          title={task?.title ?? translate("Task detail")}
          description={translate("Review and manage task information, assignment and tracked time.")}
        />

        <div
          className="task-detail-content"
          aria-live="polite"
        >
          <Link
            className="task-back-link"
            to="/tasks"
          >
            {translate("Back to tasks")}
          </Link>

          {hasValidTaskId && isLoading && (
            <section className="dashboard-state">
              <h2>{translate("Loading task")}</h2>
              <p>
                {translate("Retrieving the task, project and assignee.")}
              </p>
            </section>
          )}

          {(!hasValidTaskId ||
            (!isLoading && isNotFound)) && (
            <section
              className="dashboard-state dashboard-state--error"
              role="alert"
            >
              <h2>{translate("Task not found")}</h2>
              <p>
                {translate("The requested task does not exist or is no longer available.")}
              </p>
            </section>
          )}

          {hasValidTaskId &&
            !isLoading &&
            !isNotFound &&
            errorMessage && (
              <section
                className="dashboard-state dashboard-state--error"
                role="alert"
              >
                <h2>{translate("Task unavailable")}</h2>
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

          {hasValidTaskId &&
            !isLoading &&
            !isNotFound &&
            !errorMessage &&
            task && (
              <>
                {canManage && <section className="task-management-toolbar">
                  <div>
                    <p className="eyebrow">
                      {translate("Task management")}
                    </p>
                    
                  </div>

                  <div className="task-action-buttons">
                    <button
                      className="task-action-button task-action-button--secondary"
                      type="button"
                      disabled={isActionRunning}
                      onClick={() => {
                        setIsEditing((current) => !current)
                        setActionMessage(null)
                        setActionError(null)
                      }}
                    >
                      {isEditing
                        ? translate("Close editor")
                        : translate("Edit task")}
                    </button>

                    <button
                      className="task-action-button task-action-button--danger"
                      type="button"
                      disabled={isActionRunning}
                      onClick={() => {
                        void handleDelete()
                      }}
                    >
                      {isDeleting
                        ? translate("Deleting…")
                        : translate("Delete task")}
                    </button>
                  </div>
                </section>}

                {isEditing && canManage && (
                  <FormDrawer title={translate("Edit task")} onClose={() => setIsEditing(false)}>
                  <TaskForm
                    mode="edit"
                    session={session}
                    projects={projects}
                    initialTask={task}
                    onSaved={handleTaskSaved}
                    onCancel={() => {
                      setIsEditing(false)
                    }}
                  />
                </FormDrawer>
                )}

                <section className="task-detail-overview">
                  <header className="task-detail-heading">
                    <div>
                      <span className="task-reference">
                        {translate("Task #")}{task.id}
                      </span>

                      <h2>{translate("Task information")}</h2>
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

                  <p className="task-detail-description">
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

                  <dl className="task-detail-metadata">
                    <div>
                      <dt>{translate("Project")}</dt>
                      <dd>
                        {task.projectId === null ? (
                          translate('No project')
                        ) : (
                          <Link
                            className="task-relation-link"
                            to={`/projects/${task.projectId}`}
                          >
                            {projectName}
                          </Link>
                        )}
                      </dd>
                    </div>

                    <div>
                      <dt>{translate("Assignee")}</dt>
                      <dd>{task.assigneeId === null ? translate('Not assigned') : assigneeName}</dd>
                    </div>

                    <div>
                      <dt>{translate("Planned start date")}</dt>
                      <dd>{task.plannedStartDate ? new Intl.DateTimeFormat(getLanguage(), { dateStyle: "medium" }).format(parseDate(task.plannedStartDate)) : translate("Not scheduled")}</dd>
                    </div>
                    <div>
                      <dt>{translate("Due date")}</dt>
                      <dd>{task.dueDate ? new Intl.DateTimeFormat(getLanguage(), { dateStyle: "medium" }).format(parseDate(task.dueDate)) : translate("Not scheduled")}</dd>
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
                      <dt>{translate("Timer status")}</dt>
                      <dd>{getTimerStatus(task)}</dd>
                    </div>

                    <div>
                      <dt>{translate("Timer started")}</dt>
                      <dd>
                        {formatDateTime(
                          task.timerStartedAt,
                        )}
                      </dd>
                    </div>

                    <div>
                      <dt>{translate("Created")}</dt>
                      <dd>
                        {formatDateTime(task.createdAt)}
                      </dd>
                    </div>

                    <div>
                      <dt>{translate("Last updated")}</dt>
                      <dd>
                        {formatDateTime(task.updatedAt)}
                      </dd>
                    </div>
                  </dl>

                  <section
                    className="task-timer-controls"
                    aria-busy={isActionRunning}
                  >
                    <div className="task-timer-controls-heading">
                      <div>
                        <p className="eyebrow">
                          {translate("Timer workflow")}
                        </p>

                        <h3>{translate("Task controls")}</h3>
                      </div>

                      <p>
                        {translate("Start, pause or complete the current task.")}
                      </p>
                    </div>

                    {!canTrack ? <p>{translate('Read-only or access not confirmed')}</p> : task.status === 'COMPLETED' ? (
                      <p className="task-completed-message">
                        {translate("This task is completed and its timer cannot be restarted.")}
                      </p>
                    ) : (
                      <div className="task-action-buttons">
                        {task.timerActive ? (
                          <button
                            className="task-action-button task-action-button--secondary"
                            type="button"
                            disabled={isActionRunning}
                            onClick={handlePause}
                          >
                            {activeAction === 'pause'
                              ? translate("Pausing...")
                              : translate("Pause timer")}
                          </button>
                        ) : (
                          <button
                            className="task-action-button task-action-button--primary"
                            type="button"
                            disabled={isActionRunning}
                            onClick={handleStartOrResume}
                          >
                            {activeAction === 'start'
                              ? translate("Starting...")
                              : activeAction === 'resume'
                                ? translate("Resuming...")
                                : shouldResume
                                  ? translate("Resume timer")
                                  : translate("Start timer")}
                          </button>
                        )}

                        <button
                          className="task-action-button task-action-button--danger"
                          type="button"
                          disabled={isActionRunning}
                          onClick={handleComplete}
                        >
                          {activeAction === 'complete'
                            ? translate("Completing...")
                            : translate("Complete task")}
                        </button>
                      </div>
                    )}

                    {actionMessage && (
                      <p
                        className="task-action-message task-action-message--success"
                        role="status"
                      >
                        {translate(actionMessage ?? '')}
                      </p>
                    )}

                    {actionError && (
                      <p
                        className="task-action-message task-action-message--error"
                        role="alert"
                      >
                        {translate(actionError ?? '')}
                      </p>
                    )}
                  </section>
                </section>
                <DocumentsPanel kind="tasks" parentId={task.id} projectId={task.projectId}
                  standaloneAssigneeId={task.assigneeId} projectRole={projectRole} session={session} />
              </>
            )}
        </div>
      </section>
    </main>
  )
}
