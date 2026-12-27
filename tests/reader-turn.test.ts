import { describe, expect, test } from 'vitest'
import { canTurn, configureRenderer } from '../src/reader'

describe('configureRenderer', () => {
  test('sets one full-height column and lifts the 720px block cap', () => {
    const attrs: Record<string, string> = {}
    configureRenderer({ setAttribute: (name, value) => (attrs[name] = value) })
    expect(attrs).toEqual({
      flow: 'paginated',
      'max-column-count': '1',
      'max-inline-size': '2000px',
      gap: '5%',
    })
  })
})

describe('canTurn', () => {
  test('blocks next at the end of the book and prev at the start', () => {
    expect(canTurn('next', false, true)).toBe(false)
    expect(canTurn('next', false, false)).toBe(true)
    expect(canTurn('prev', true, false)).toBe(false)
    expect(canTurn('prev', false, true)).toBe(true)
  })
})
