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
  test('snaps side padding and holds back one line on the right for the floating ball', () => {
    // 28px font, line-height 1.9 -> 53.2px pitch; 674 wide fits 12 lines,
    // one of which is reserved on the right, leaving 11 text lines.
    const p = sidePadding(674, 28)
    expect(p.left).toBe(Math.floor((674 - 12 * 53.2) / 2))
    const content = 674 - p.left - p.right
    expect(content).toBeGreaterThanOrEqual(11 * 53.2)
    expect(content).toBeLessThan(12 * 53.2)
    expect(p.right - p.left).toBeGreaterThanOrEqual(53.2)
    // Smaller screens also keep the one-line reserve.
    const narrow = sidePadding(412, 28)
    expect(narrow.left).toBeGreaterThanOrEqual(12)
    expect(narrow.right - narrow.left).toBeGreaterThanOrEqual(53.2)
    expect(sidePadding(0, 28)).toEqual({ left: 0, right: 0 })
    // When only one line fits, no extra reserve is taken.
    expect(sidePadding(100, 28).right).toBe(sidePadding(100, 28).left)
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
