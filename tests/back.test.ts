import { describe, expect, test } from 'vitest'
import { resolveBack } from '../src/back'

describe('resolveBack', () => {
  test('reader goes back to shelf, never exits', () => {
    expect(resolveBack('reader', { hasServer: true, feedDepth: 0 })).toBe('close-reader')
  })

  test('shelf pops a nested feed before exiting', () => {
    expect(resolveBack('shelf', { hasServer: true, feedDepth: 2 })).toBe('pop-feed')
    expect(resolveBack('shelf', { hasServer: true, feedDepth: 0 })).toBe('exit')
  })

  test('settings returns to shelf only when a server is configured', () => {
    expect(resolveBack('settings', { hasServer: true, feedDepth: 0 })).toBe('to-shelf')
    expect(resolveBack('settings', { hasServer: false, feedDepth: 0 })).toBe('exit')
  })
})
