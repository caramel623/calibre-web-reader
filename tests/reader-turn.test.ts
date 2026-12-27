import { describe, expect, test } from 'vitest'
import { canTurn } from '../src/reader'

describe('canTurn', () => {
  test('blocks next at the end of the book and prev at the start', () => {
    expect(canTurn('next', false, true)).toBe(false)
    expect(canTurn('next', false, false)).toBe(true)
    expect(canTurn('prev', true, false)).toBe(false)
    expect(canTurn('prev', false, true)).toBe(true)
  })
})
