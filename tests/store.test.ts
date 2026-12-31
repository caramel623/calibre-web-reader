import { beforeEach, describe, expect, test, vi } from 'vitest'

const prefStore = new Map<string, string>()
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    // Delayed storage widens the race window between load and save.
    get: vi.fn(async ({ key }: { key: string }) => {
      await delay(1)
      return { value: prefStore.get(key) ?? null }
    }),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => {
      await delay(1)
      prefStore.set(key, value)
    }),
  },
}))

import {
  addBookmark,
  DEFAULT_READER_PREFS,
  flushProgressSave,
  getBook,
  getBooks,
  importRecords,
  loadReaderPrefs,
  loadShelves,
  upsertBook,
  upsertProgress,
} from '../src/store'

beforeEach(() => prefStore.clear())

describe('write queue', () => {
  test('parallel upsertBook keeps every book', async () => {
    await Promise.all(
      Array.from({ length: 10 }, (_, i) => upsertBook({ id: `b${i}`, title: `書${i}` })),
    )
    const ids = (await getBooks()).map((b) => b.id).sort()
    expect(ids).toEqual(Array.from({ length: 10 }, (_, i) => `b${i}`))
  })

  test('parallel addBookmark and progress saves do not clobber each other', async () => {
    await upsertBook({ id: 'b1', title: '書', fraction: 0.1 })
    await Promise.all([
      addBookmark('b1', { cfi: 'c1', label: '第一章', createdAt: 1 }),
      addBookmark('b1', { cfi: 'c2', label: '第二章', createdAt: 2 }),
      (async () => {
        upsertProgress('b1', 'c3', 0.5)
        await flushProgressSave()
      })(),
    ])
    const rec = await getBook('b1')
    expect(rec?.bookmarks?.map((b) => b.cfi).sort()).toEqual(['c1', 'c2'])
    expect(rec?.fraction).toBe(0.5)
    expect(rec?.updatedAt).toBeGreaterThan(0)
  })

  test('parallel importRecords and upsertBook do not clobber each other', async () => {
    await upsertBook({ id: 'local', title: '在機' })
    await Promise.all([
      upsertBook({ id: 'later', title: '後寫' }),
      importRecords(
        JSON.stringify({
          version: 1,
          exportedAt: '2026-01-01T00:00:00.000Z',
          books: [{ id: 'imported', title: '匯入' }],
        }),
      ),
    ])
    const ids = (await getBooks()).map((b) => b.id).sort()
    expect(ids).toEqual(['imported', 'later', 'local'])
  })
})

describe('importRecords validation', () => {
  const base = { version: 1, exportedAt: '2026-01-01T00:00:00.000Z' }

  test('rejects a file whose books is not an array', async () => {
    await expect(importRecords(JSON.stringify({ ...base, books: 'nope' }))).rejects.toThrow(
      '記錄檔格式錯誤',
    )
  })

  test('sanitizes invalid reader prefs and drops invalid shelves', async () => {
    await importRecords(
      JSON.stringify({
        ...base,
        books: [],
        readerPrefs: {
          vertical: 'yes',
          fontFamily: 'Comic Sans MS',
          fontSize: 99,
          theme: 'neon',
          invertVolumeKeys: 1,
        },
        shelves: [
          { id: 's1', name: '想讀' },
          { bad: true },
          { id: 2, name: '壞id' },
          { id: 's2', name: 3 },
        ],
      }),
    )
    expect(await loadReaderPrefs()).toEqual({ ...DEFAULT_READER_PREFS, fontSize: 32 })
    expect(await loadShelves()).toEqual([{ id: 's1', name: '想讀' }])
  })

  test('falls back to defaults for non-finite fontSize', async () => {
    await importRecords(
      JSON.stringify({ ...base, books: [], readerPrefs: { fontSize: null } }),
    )
    const prefs = await loadReaderPrefs()
    expect(prefs.fontSize).toBe(DEFAULT_READER_PREFS.fontSize)
    expect(prefs.fontFamily).toBe(DEFAULT_READER_PREFS.fontFamily)
    expect(prefs.theme).toBe(DEFAULT_READER_PREFS.theme)
  })
})