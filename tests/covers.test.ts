import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createCoverCache } from '../src/covers'

const origCreate = URL.createObjectURL
const origRevoke = URL.revokeObjectURL
let createObj: ReturnType<typeof vi.fn>

beforeEach(() => {
  let n = 0
  createObj = vi.fn(() => `blob:cover-${++n}`)
  ;(URL as unknown as { createObjectURL: unknown }).createObjectURL = createObj
  ;(URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn()
})
afterEach(() => {
  ;(URL as unknown as { createObjectURL: unknown }).createObjectURL = origCreate
  ;(URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = origRevoke
})

describe('createCoverCache', () => {
  test('fetches each URL once and reuses the object URL', async () => {
    const fetchBlob = vi.fn(async () => new Blob(['x']))
    const cache = createCoverCache(fetchBlob)
    const a = await cache.get('https://s/cover/1')
    const b = await cache.get('https://s/cover/1')
    expect(a).toBe('blob:cover-1')
    expect(b).toBe('blob:cover-1')
    expect(fetchBlob).toHaveBeenCalledTimes(1)
    expect(createObj).toHaveBeenCalledTimes(1)
  })

  test('dedupes concurrent requests for the same URL', async () => {
    let resolve!: (b: Blob) => void
    const fetchBlob = vi.fn(() => new Promise<Blob>((r) => (resolve = r)))
    const cache = createCoverCache(fetchBlob)
    const p1 = cache.get('https://s/cover/2')
    const p2 = cache.get('https://s/cover/2')
    resolve(new Blob(['y']))
    expect(await p1).toBe(await p2)
    expect(fetchBlob).toHaveBeenCalledTimes(1)
  })

  test('returns null on failure and retries on the next call', async () => {
    const fetchBlob = vi
      .fn<(url: string) => Promise<Blob>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Blob(['z']))
    const cache = createCoverCache(fetchBlob)
    expect(await cache.get('https://s/cover/3')).toBeNull()
    expect(await cache.get('https://s/cover/3')).toBe('blob:cover-1')
    expect(fetchBlob).toHaveBeenCalledTimes(2)
  })
})
