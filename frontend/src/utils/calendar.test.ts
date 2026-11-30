import { describe, expect, it } from 'vitest'
import type { Task } from '../types/task'
import { calendarDays, dateKey, isOverdue, parseDate, taskOnDay, weekSegments } from './calendar'

const task: Task = {
  id: 1, title: 'Release', description: null, status: 'IN_PROGRESS', priority: 'HIGH',
  projectId: null, assigneeId: 1, plannedStartDate: '2026-12-30', dueDate: '2027-01-02',
  totalTimeSeconds: 0, timerActive: false, timerStartedAt: null, createdAt: '', updatedAt: '',
}

describe('calendar planning', () => {
  it('uses Monday-first month and week grids across year boundaries', () => {
    const month = calendarDays(parseDate('2026-12-01'), 'month')
    expect(month).toHaveLength(42)
    expect(dateKey(month[0])).toBe('2026-11-30')
    const week = calendarDays(parseDate('2027-01-01'), 'week')
    expect(week.map(dateKey)).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'])
  })

  it('includes both ends of a range and treats a single date as one day', () => {
    expect(taskOnDay(task, '2026-12-30')).toBe(true)
    expect(taskOnDay(task, '2027-01-02')).toBe(true)
    expect(taskOnDay(task, '2027-01-03')).toBe(false)
    expect(taskOnDay({ ...task, plannedStartDate: null }, '2027-01-02')).toBe(true)
    expect(taskOnDay({ ...task, plannedStartDate: null }, '2027-01-01')).toBe(false)
    expect(taskOnDay({ ...task, plannedStartDate: null, dueDate: null }, '2027-01-02')).toBe(false)
  })

  it('marks unfinished tasks overdue only after their due date', () => {
    expect(isOverdue(task, '2027-01-02')).toBe(false)
    expect(isOverdue(task, '2027-01-03')).toBe(true)
    expect(isOverdue({ ...task, status: 'COMPLETED' }, '2027-01-03')).toBe(false)
  })
})

describe('weekly range lanes', () => {
  it('clips multi-day tasks at week boundaries and separates overlapping tasks', () => {
    const days = calendarDays(parseDate('2026-12-30'), 'week')
    const spanning = { ...task, plannedStartDate: '2026-12-26', dueDate: '2027-01-05' }
    const overlap = { ...task, id: 2, plannedStartDate: '2026-12-30', dueDate: '2026-12-31' }
    const later = { ...task, id: 3, plannedStartDate: '2027-01-01', dueDate: null }
    const unscheduled = { ...task, id: 4, plannedStartDate: null, dueDate: null }
    expect(weekSegments([spanning, overlap, later, unscheduled], days).map(s =>
      [s.task.id, s.first, s.last, s.lane, s.continuesBefore, s.continuesAfter]
    )).toEqual([
      [1, 0, 6, 0, true, true],
      [2, 2, 3, 1, false, false],
      [3, 4, 4, 1, false, false],
    ])
  })
})
