import type { Task } from '../types/task'

export function dateKey(date: Date): string {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

export function parseDate(key: string): Date {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day, 12)
}

export function addDays(date: Date, count: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + count, 12)
}

export function monday(date: Date): Date {
  return addDays(date, -((date.getDay() + 6) % 7))
}

export function calendarDays(anchor: Date, view: 'month' | 'week'): Date[] {
  const first = view === 'week' ? monday(anchor) : monday(new Date(anchor.getFullYear(), anchor.getMonth(), 1, 12))
  return Array.from({ length: view === 'week' ? 7 : 42 }, (_, index) => addDays(first, index))
}

export function taskOnDay(task: Task, day: string): boolean {
  const start = task.plannedStartDate ?? task.dueDate
  const end = task.dueDate ?? task.plannedStartDate
  return Boolean(start && end && start <= day && day <= end)
}

export function isOverdue(task: Task, today: string): boolean {
  return Boolean(task.dueDate && task.dueDate < today && task.status !== 'COMPLETED')
}

export interface WeekSegment {
  task: Task
  first: number
  last: number
  lane: number
  continuesBefore: boolean
  continuesAfter: boolean
}

/** Pack visible date ranges into non-overlapping lanes within a single week. */
export function weekSegments(tasks: Task[], days: Date[]): WeekSegment[] {
  const keys = days.map(dateKey)
  if (keys.length === 0) return []
  const candidates = tasks.flatMap(task => {
    const first = keys.findIndex(key => taskOnDay(task, key))
    if (first < 0) return []
    let last = first
    while (last + 1 < keys.length && taskOnDay(task, keys[last + 1])) last++
    const start = task.plannedStartDate ?? task.dueDate ?? ''
    const end = task.dueDate ?? task.plannedStartDate ?? ''
    return [{ task, first, last, continuesBefore: start < keys[0], continuesAfter: end > keys[keys.length - 1] }]
  }).sort((a, b) => a.first - b.first || b.last - a.last || a.task.id - b.task.id)
  const laneEnds: number[] = []
  return candidates.map(segment => {
    let lane = laneEnds.findIndex(end => end < segment.first)
    if (lane < 0) lane = laneEnds.length
    laneEnds[lane] = segment.last
    return { ...segment, lane }
  })
}
