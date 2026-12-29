import { describe, expect, test } from 'vitest'
import { canTurn, configureRenderer, sidePadding } from '../src/reader'

describe('configureRenderer', () => {
  test('fills the host and leaves margins to the host padding', () => {
    const attrs: Record<string, string> = {}
    configureRenderer({ setAttribute: (name, value) => (attrs[name] = value) })
    expect(attrs).toEqual({
      flow: 'paginated',
      'max-column-count': '1',
      'max-inline-size': '2000px',
      margin: '16px',
      gap: '0%',
    })
  })
})

describe('sidePadding', () => {
  test('snaps side padding so a whole number of lines fills the width', () => {
    // 28px font, line-height 1.9 -> 53.2px pitch; 674 wide fits 12 lines.
    const p = sidePadding(674, 28)
    expect(p).toBe(Math.floor((674 - 12 * 53.2) / 2))
    expect(674 - 2 * p).toBeGreaterThanOrEqual(12 * 53.2)
    expect(Math.round((674 - 2 * p) / 53.2)).toBe(12)
    // Never squeezes below the minimum side blank.
    expect(sidePadding(412, 28)).toBeGreaterThanOrEqual(12)
    expect(sidePadding(0, 28)).toBe(0)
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
