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
  test('centers a whole number of lines and holds back one line in total for the floating ball', () => {
    // 28px font, line-height 1.9 -> 53.2px pitch; 12 lines fit edge-to-edge,
    // holding one line back in total leaves 11 centered lines (half a line each side).
    const p = sidePadding(674, 28)
    const content = 674 - 2 * p
    expect(p).toBe(Math.floor((674 - 11 * 53.2) / 2))
    expect(content).toBeGreaterThanOrEqual(11 * 53.2)
    expect(content).toBeLessThan(12 * 53.2)
    expect(p).toBeGreaterThan(Math.floor((674 - 12 * 53.2) / 2))
    // Smaller screens still center a whole number of lines with side blank.
    expect(sidePadding(412, 28)).toBeGreaterThanOrEqual(12)
    expect(sidePadding(0, 28)).toBe(0)
  })

  test('keeps ink on the last line clear of the floating ball on a 674px MoMoBook', () => {
    // The ball occupies ~14.4–54.4 CSS px at the right edge, so the gap from
    // line ink to the viewport edge (pad + (pitch - fontSize)/2) must be >= 55.
    const inkGap = (pad: number, fontSize: number) =>
      pad + (fontSize * 1.9 - fontSize) / 2
    // 28px already clears the ball: still exactly 11 centered lines, pad 44.
    expect(sidePadding(674, 28)).toBe(44)
    // 26px and 24px needed one fewer line to clear it.
    expect(inkGap(sidePadding(674, 26), 26)).toBeGreaterThanOrEqual(55)
    expect(inkGap(sidePadding(674, 24), 24)).toBeGreaterThanOrEqual(55)
    for (let fontSize = 14; fontSize <= 32; fontSize++)
      expect(inkGap(sidePadding(674, fontSize), fontSize)).toBeGreaterThanOrEqual(55)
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
