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
  it('localises authentication, permissions, upload limits and concurrent edits', () => {
    const cases = [
      ['Invalid email or password.', 'Email ou palavra-passe inválidos.'],
      ['You do not have permission to perform this operation.', 'Não tem permissão para realizar esta operação.'],
      ['The upload exceeds the permitted file size.', 'O ficheiro excede o tamanho permitido.'],
      ['The project membership was modified by another request. Refresh and try again.', 'A associação ao projeto foi alterada por outro pedido. Atualize os dados e tente novamente.'],
    ]
    for (const [source, target] of cases) {
      expect(translate(source, {}, 'pt-PT')).toBe(target)
      expect(translate(source, {}, 'en-GB')).toBe(source)
    }
    expect(translate('Unknown API message', {}, 'pt-PT')).toBe('Unknown API message')
  })
  it('preserves names and other supplied values when translating notices', () => {
    expect(translate("{name}'s role was updated.", { name: 'Pending' }, 'pt-PT')).toBe('O papel de Pending foi atualizado.')
    expect(translate("{name}'s role was updated.", { name: 'Pending' }, 'en-GB')).toBe("Pending's role was updated.")
  })
})
