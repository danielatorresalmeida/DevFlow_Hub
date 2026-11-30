import { FormDrawer } from '../components/FormDrawer'
import { translate, useLanguage, getLanguage, domainLabel } from '../i18n/language'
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
import { addDays, calendarDays, dateKey, isOverdue, parseDate, taskOnDay, weekSegments } from '../utils/calendar'

const dayNames = () => Array.from({ length: 7 }, (_, index) => new Intl.DateTimeFormat(getLanguage(), { weekday: 'short' }).format(new Date(2026, 10, 30 + index, 12)))
const fullDate = () => new Intl.DateTimeFormat(getLanguage(), { dateStyle: 'full' })
const monthTitle = () => new Intl.DateTimeFormat(getLanguage(), { month: 'long', year: 'numeric' })
const shortDate = () => new Intl.DateTimeFormat(getLanguage(), { month: 'short', day: 'numeric', year: 'numeric' })

export function CalendarPage() {
  useLanguage()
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
  const [rangeAnchor, setRangeAnchor] = useState<string | null>(null)
  const [rangeEnd, setRangeEnd] = useState<string | null>(null)
  const rangeStart = rangeAnchor && rangeEnd ? [rangeAnchor, rangeEnd].sort()[0] : null
  const rangeFinish = rangeAnchor && rangeEnd ? [rangeAnchor, rangeEnd].sort()[1] : null
  function selectDay(key: string) {
    setSelected(key)
    if (rangeAnchor !== null) setRangeEnd(key)
  }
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
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : translate("Calendar unavailable."))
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
      <span>{domainLabel(task.status)}{task.dueDate ? ` · ${translate('Due {date}', { date: shortDate().format(parseDate(task.dueDate)) })}` : ''}{isOverdue(task, today) ? ` · ${translate('Overdue')}` : ''}</span>
    </Link>
  }
  return <main className="page workspace-calendar"><section className="card card--wide">
    <AppHeader title={translate("Calendar")} description={translate("Plan accessible tasks and keep track of their deadlines.")} />
    {loading ? <p role="status">{translate("Loading calendar…")}</p> : error ? <section role="alert" className="dashboard-state dashboard-state--error">
      <p>{translate(error ?? '')}</p><button className="secondary-button" type="button" onClick={() => setReload(value => value + 1)}>{translate("Try again")}</button>
    </section> : <div className="calendar-content">
      <div className="workspace-filter-bar">
        <label>{translate("Project")}<select value={projectFilter} onChange={event => setProjectFilter(event.target.value)}>
          <option value="all">{translate("All projects")}</option><option value="personal">{translate("Standalone tasks")}</option>
          {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select></label>
        <label>{translate("Assignee")}<select value={assigneeFilter} onChange={event => setAssigneeFilter(event.target.value)}>
          <option value="all">{translate("All assignees")}</option><option value="unassigned">{translate("Not assigned")}</option>
          {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select></label>
        <button type="button" className="secondary-button" onClick={() => { setProjectFilter('all'); setAssigneeFilter('all') }}>{translate("Clear filters")}</button>
        <button type="button" className="task-action-button task-action-button--primary" onClick={() => { setCreateOpen(value => !value); setNotice(null) }}>{createOpen ? translate("Close form") : translate("New task")}</button>
      </div>
      {createOpen && <FormDrawer title={translate("Create task")} onClose={() => setCreateOpen(false)}>
                  <TaskForm mode="create" session={session} projects={projects} defaultDate={rangeStart ?? selected} defaultDueDate={rangeFinish ?? selected} onCancel={() => setCreateOpen(false)} onSaved={task => {
        setTasks(current => [task, ...current]); setCreateOpen(false); setNotice('Task created.'); setRangeAnchor(null); setRangeEnd(null)
        if (task.plannedStartDate || task.dueDate) {
          const key = task.plannedStartDate || task.dueDate!
          setAnchor(parseDate(key)); setSelected(key)
        }
        setProjectFilter('all'); setAssigneeFilter('all')
      }} />
                </FormDrawer>}
      {notice && <p role="status">{translate(notice ?? '')}</p>}
      <div className="calendar-toolbar">
        <div className="calendar-navigation">
          <button type="button" className="secondary-button" aria-label={translate("Previous period")} onClick={() => navigate(-1)}>‹</button>
          <button type="button" className="secondary-button" onClick={() => { setAnchor(new Date()); setSelected(dateKey(new Date())) }}>{translate("Today")}</button>
          <button type="button" className="secondary-button" aria-label={translate("Next period")} onClick={() => navigate(1)}>›</button>
        </div>
        <h2>{view === 'month' ? monthTitle().format(anchor) : `${shortDate().format(days[0])} – ${shortDate().format(days[6])}`}</h2>
        <div className="workspace-view-toggle" role="group" aria-label={translate("Calendar view")}>
          <button type="button" aria-pressed={view === 'month'} onClick={() => selectView('month')}>{translate("Month")}</button>
          <button type="button" aria-pressed={view === 'week'} onClick={() => selectView('week')}>{translate("Week")}</button>
        </div>
      </div>
      <div className="calendar-range-toolbar">
        <button type="button" className="secondary-button" disabled={createOpen} aria-pressed={rangeAnchor !== null} onClick={() => {
          if (rangeAnchor === null) { setRangeAnchor(selected); setRangeEnd(null) }
          else { setRangeAnchor(null); setRangeEnd(null) }
        }}>{translate(rangeAnchor === null ? "Select date range" : "Cancel range")}</button>
        {rangeAnchor !== null && rangeEnd === null && <p role="status">{translate("Choose the last day of the range.")}</p>}
        {rangeStart && rangeFinish && <><p role="status">{translate("Selected range")}: {shortDate().format(parseDate(rangeStart))} – {shortDate().format(parseDate(rangeFinish))}</p>
          <button type="button" className="task-action-button task-action-button--primary" disabled={createOpen} onClick={() => setCreateOpen(true)}>{translate("Create task in range")}</button></>}
      </div>
      <div className="calendar-scroll">
        <div className="calendar-grid" aria-label={translate("Calendar days")}>
          {dayNames().map((name, index) => <span className={`calendar-weekday${index >= 5 ? " calendar-weekday--weekend" : ""}`} key={name}>{name}</span>)}
          {Array.from({ length: days.length / 7 }, (_, index) => {
            const week = days.slice(index * 7, index * 7 + 7)
            const segments = weekSegments(filtered, week)
            const lanes = Math.max(1, ...segments.map(segment => segment.lane + 1))
            return <div key={dateKey(week[0])} className="calendar-week-row"
              style={{ gridTemplateRows: `38px repeat(${lanes}, minmax(30px, auto)) minmax(24px, 1fr)` }}>
              {week.map((date, column) => {
                const key = dateKey(date)
                const count = filtered.filter(task => taskOnDay(task, key)).length
                return <div key={key} style={{ gridColumn: column + 1, gridRow: `1 / ${lanes + 3}` }}
                  className={`calendar-day${view === 'month' && date.getMonth() !== anchor.getMonth() ? ' calendar-day--outside' : ''}${key === selected ? ' calendar-day--selected' : ''}${column >= 5 ? ' calendar-day--weekend' : ''}${rangeStart && rangeFinish && key >= rangeStart && key <= rangeFinish ? ' calendar-day--range' : ''}`}>
                  <button type="button" className="calendar-day-number"
                    aria-label={translate(count === 1 ? "{date}, {count} task" : "{date}, {count} tasks", { date: fullDate().format(date), count })}
                    aria-pressed={key === selected} aria-current={key === today ? 'date' : undefined}
                    onClick={() => selectDay(key)}>{date.getDate()}</button>
                </div>
              })}
              {segments.map(({ task, first, last, lane, continuesBefore, continuesAfter }) =>
                <Link key={task.id} to={`/tasks/${task.id}`} title={task.title}
                  style={{ gridColumn: `${first + 1} / ${last + 2}`, gridRow: lane + 2 }}
                  className={`calendar-chip calendar-range calendar-task--${task.status.toLowerCase().replace(/_/g, '-')}${isOverdue(task, today) ? ' calendar-chip--overdue' : ''}${continuesBefore ? ' calendar-range--before' : ''}${continuesAfter ? ' calendar-range--after' : ''}`}>{task.title}</Link>)}
            </div>
          })}
        </div>
      </div>
      <p className="calendar-hint">{translate("Task bars span their planned dates within each week.")}</p>
      <div className="calendar-agenda">
        <section aria-label={translate("Selected day")}><h3>{fullDate().format(parseDate(selected))}</h3>{selectedTasks.length ? selectedTasks.map(taskLink) : <p>{translate("No tasks scheduled.")}</p>}</section>
        <section aria-label={translate("Overdue tasks")}><h3>{translate('Overdue')} · {overdue.length}</h3>{overdue.length ? overdue.map(taskLink) : <p>{translate("No overdue tasks.")}</p>}</section>
        <section aria-label={translate("Unscheduled tasks")}><h3>{translate('Unscheduled')} · {unscheduled.length}</h3>{unscheduled.length ? unscheduled.map(taskLink) : <p>{translate("All visible tasks have dates.")}</p>}</section>
      </div>
    </div>}
  </section></main>
}
