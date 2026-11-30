import { describe, expect, it } from 'vitest'
import { portuguese } from './pt'
import { translate } from './language'

describe('Portuguese catalogue integrity', () => {
  it('preserves interpolation variables and contains no empty translations', () => {
    const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
    for (const [source, target] of Object.entries(portuguese)) {
      expect(target.trim(), source).not.toBe('')
      expect(placeholders(target), source).toEqual(placeholders(source))
    }
  })
  it('uses the correct gender for document context and singular counts', () => {
    expect(translate('Keep notes, decisions and reference material with this task.', {}, 'pt-PT')).toContain('nesta tarefa')
    expect(translate('Keep notes, decisions and reference material with this project.', {}, 'pt-PT')).toContain('neste projeto')
    expect(translate('member', {}, 'pt-PT')).toBe('membro')
    expect(translate('members', {}, 'pt-PT')).toBe('membros')
    expect(translate('Showing {count} of {total} project', { count: 1, total: 1 }, 'pt-PT')).toBe('A mostrar 1 de 1 projeto')
  })
})
