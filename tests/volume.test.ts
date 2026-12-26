import { describe, expect, test } from 'vitest'
import { mapVolumeKey } from '../src/volume'

describe('mapVolumeKey', () => {
  test('default mapping: volume-up is previous page, volume-down is next', () => {
    expect(mapVolumeKey('up', false)).toBe('prev')
    expect(mapVolumeKey('down', false)).toBe('next')
  })

  test('inverted mapping swaps both keys', () => {
    expect(mapVolumeKey('up', true)).toBe('next')
    expect(mapVolumeKey('down', true)).toBe('prev')
  })
})
