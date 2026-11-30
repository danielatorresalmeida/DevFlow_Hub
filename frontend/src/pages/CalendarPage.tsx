import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { getTasks } from '../api/tasksApi'
import { getProjects } from '../api/projectsApi'
import { getCollaborators } from '../api/collaboratorsApi'
import { useAuth } from '../auth/useAuth'
import { AppHeader } from '../components/AppHeader'
import { TaskForm } from '../components/TaskForm'
import type { Task } from '../types/task'
import type { Project } from '../types/project'
import type { Collaborator } from '../types/collaborator'
import { addDays, calendarDays, dateKey, isOverdue, parseDate, taskOnDay } from '../utils/calendar'

const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' })
const monthTitle = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

export function CalendarPage() {
  const { session } = useAuth()
  const [tasks, setTasks] = useState<Task[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [collaborators, setCollaborators] = useState<Collaborator[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [anchor, setAnchor] = useState(() => new Date())
  const [selected, setSelected] = useState(() => dateKey(new Date()))
  const [view, setView] = useState<'month' | 'week'>('month')
  const [projectFilter, setProjectFilter] = useState('all')
  const [assigneeFilter, setAssigneeFilter] = useState('all')
  const [createOpen, setCreateOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (!session) return
    const controller = new AbortController()
    async function load() {
      if (!session) return
      setLoading(true)
      setError(null)
      try {
        const [work, projectList, people] = await Promise.all([
          getTasks(session, controller.signal),
          getProjects(session, controller.signal),
          getCollaborators(session, controller.signal),
        ])
        if (!controller.signal.aborted) {
          setTasks(work); setProjects(projectList); setCollaborators(people)
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Calendar unavailable.')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [session, reload])

  if (!session) return null
  const today = dateKey(new Date())
  const days = calendarDays(anchor, view)
  const filtered = tasks.filter(task =>
    (projectFilter === 'all' || (projectFilter === 'personal' ? task.projectId === null : String(task.projectId) === projectFilter)) &&
    (assigneeFilter === 'all' || (assigneeFilter === 'unassigned' ? task.assigneeId === null : String(task.assigneeId) === assigneeFilter)))
  const selectedTasks = filtered.filter(task => taskOnDay(task, selected))
  const overdue = filtered.filter(task => isOverdue(task, today))
  const unscheduled = filtered.filter(task => !task.plannedStartDate && !task.dueDate)
  const people = collaborators.filter(person => tasks.some(task => task.assigneeId === person.id))
  function navigate(direction: number) {
    const next = view === 'week' ? addDays(anchor, direction * 7) : new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1, 12)
    setAnchor(next); setSelected(dateKey(next))
  }
  function selectView(next: 'month' | 'week') {
    setView(next); setAnchor(parseDate(selected))
  }
  function taskLink(task: Task) {
    return <Link key={task.id} className={`calendar-task calendar-task--${task.status.toLowerCase().replace(/_/g, '-')}`} to={`/tasks/${task.id}`}>
      <strong>{task.title}</strong>
      <span>{task.status.replaceAll('_', ' ')}{task.dueDate ? ` · Due ${shortDate.format(parseDate(task.dueDate))}` : ''}{isOverdue(task, today) ? ' · Overdue' : ''}</span>
    </Link>
  }
  return <main className="page workspace-calendar"><section className="card card--wide">
    <AppHeader title="Calendar" description="Plan accessible tasks and keep track of their deadlines." />
    {loading ? <p role="status">Loading calendar…</p> : error ? <section role="alert" className="dashboard-state dashboard-state--error">
      <p>{error}</p><button className="secondary-button" type="button" onClick={() => setReload(value => value + 1)}>Try again</button>
    </section> : <div className="calendar-content">
      <div className="workspace-filter-bar">
        <label>Project<select value={projectFilter} onChange={event => setProjectFilter(event.target.value)}>
          <option value="all">All projects</option><option value="personal">Standalone tasks</option>
          {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select></label>
        <label>Assignee<select value={assigneeFilter} onChange={event => setAssigneeFilter(event.target.value)}>
          <option value="all">All assignees</option><option value="unassigned">Not assigned</option>
          {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select></label>
        <button type="button" className="secondary-button" onClick={() => { setProjectFilter('all'); setAssigneeFilter('all') }}>Clear filters</button>
        <button type="button" className="task-action-button task-action-button--primary" onClick={() => { setCreateOpen(value => !value); setNotice(null) }}>{createOpen ? 'Close form' : 'New task'}</button>
      </div>
      {createOpen && <TaskForm mode="create" session={session} projects={projects} defaultDate={selected} onCancel={() => setCreateOpen(false)} onSaved={task => {
        setTasks(current => [task, ...current]); setCreateOpen(false); setNotice('Task created.')
        if (task.plannedStartDate || task.dueDate) {
          const key = task.plannedStartDate || task.dueDate!
          setAnchor(parseDate(key)); setSelected(key)
        }
        setProjectFilter('all'); setAssigneeFilter('all')
      }} />}
      {notice && <p role="status">{notice}</p>}
      <div className="calendar-toolbar">
        <div className="calendar-navigation">
          <button type="button" className="secondary-button" aria-label="Previous period" onClick={() => navigate(-1)}>‹</button>
          <button type="button" className="secondary-button" onClick={() => { setAnchor(new Date()); setSelected(dateKey(new Date())) }}>Today</button>
          <button type="button" className="secondary-button" aria-label="Next period" onClick={() => navigate(1)}>›</button>
        </div>
        <h2>{view === 'month' ? monthTitle.format(anchor) : `${shortDate.format(days[0])} – ${shortDate.format(days[6])}`}</h2>
        <div className="workspace-view-toggle" role="group" aria-label="Calendar view">
          <button type="button" aria-pressed={view === 'month'} onClick={() => selectView('month')}>Month</button>
          <button type="button" aria-pressed={view === 'week'} onClick={() => selectView('week')}>Week</button>
        </div>
      </div>
      <div className="calendar-scroll">
        <div className="calendar-grid" aria-label="Calendar days">
          {dayNames.map(name => <span className="calendar-weekday" key={name}>{name}</span>)}
          {days.map(date => {
            const key = dateKey(date)
            const items = filtered.filter(task => taskOnDay(task, key))
            return <div key={key} className={`calendar-day${view === 'month' && date.getMonth() !== anchor.getMonth() ? ' calendar-day--outside' : ''}${key === selected ? ' calendar-day--selected' : ''}`}>
              <button type="button" className="calendar-day-number" aria-label={`${fullDate.format(date)}, ${items.length} tasks`} aria-pressed={key === selected} aria-current={key === today ? 'date' : undefined} onClick={() => setSelected(key)}>{date.getDate()}</button>
              {items.slice(0, view === 'week' ? 6 : 2).map(task => <Link key={task.id} to={`/tasks/${task.id}`} title={task.title}
                className={`calendar-chip calendar-task--${task.status.toLowerCase().replace(/_/g, '-')}${isOverdue(task, today) ? ' calendar-chip--overdue' : ''}`}>{task.title}</Link>)}
              {items.length > (view === 'week' ? 6 : 2) && <button type="button" className="calendar-more" onClick={() => setSelected(key)}>+{items.length - (view === 'week' ? 6 : 2)} more</button>}
            </div>
          })}
        </div>
      </div>
      <p className="calendar-hint">Tasks with a date range appear on each planned day. A task with just one date appears on that day.</p>
      <div className="calendar-agenda">
        <section aria-label="Selected day"><h3>{fullDate.format(parseDate(selected))}</h3>{selectedTasks.length ? selectedTasks.map(taskLink) : <p>No tasks scheduled.</p>}</section>
        <section aria-label="Overdue tasks"><h3>Overdue · {overdue.length}</h3>{overdue.length ? overdue.map(taskLink) : <p>No overdue tasks.</p>}</section>
        <section aria-label="Unscheduled tasks"><h3>Unscheduled · {unscheduled.length}</h3>{unscheduled.length ? unscheduled.map(taskLink) : <p>All visible tasks have dates.</p>}</section>
      </div>
    </div>}
  </section></main>
}
