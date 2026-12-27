import { beforeEach, describe, expect, test, vi } from 'vitest'

const prefStore = new Map<string, string>()
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => ({ value: prefStore.get(key) ?? null })),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => {
      prefStore.set(key, value)
    }),
  },
}))

import {
  assignBookShelf,
  booksOnShelf,
  createShelf,
  deleteShelf,
  getBook,
  getBooks,
  loadShelves,
  removeBooks,
  renameShelf,
  saveShelves,
  upsertBook,
  type BookRecord,
} from '../src/store'

beforeEach(() => prefStore.clear())

describe('shelf helpers', () => {
  test('create, rename, delete', () => {
    let shelves = createShelf([], '想讀', 's1')
    shelves = createShelf(shelves, '科幻', 's2')
    expect(shelves.map((s) => s.name)).toEqual(['想讀', '科幻'])
    shelves = renameShelf(shelves, 's1', '待讀')
    expect(shelves[0].name).toBe('待讀')
    shelves = deleteShelf(shelves, 's2')
    expect(shelves).toEqual([{ id: 's1', name: '待讀' }])
  })

  test('booksOnShelf filters and setBookShelf via assignBookShelf', async () => {
    const books: BookRecord[] = [
      { id: 'b1', shelfIds: ['s1'] },
      { id: 'b2' },
      { id: 'b3', shelfIds: ['s1', 's2'] },
    ]
    expect(booksOnShelf(books, null).map((b) => b.id)).toEqual(['b1', 'b2', 'b3'])
    expect(booksOnShelf(books, 's1').map((b) => b.id)).toEqual(['b1', 'b3'])
    await upsertBook({ id: 'b2', title: '書二' })
    await assignBookShelf('b2', 's1', true)
    expect((await getBook('b2'))?.shelfIds).toEqual(['s1'])
    await assignBookShelf('b2', 's1', false)
    expect((await getBook('b2'))?.shelfIds).toEqual([])
  })

  test('shelves persist through preferences', async () => {
    await saveShelves([{ id: 's1', name: '想讀' }])
    expect(await loadShelves()).toEqual([{ id: 's1', name: '想讀' }])
  })

  test('removeBooks drops only the given ids', async () => {
    await upsertBook({ id: 'a', title: 'A' })
    await upsertBook({ id: 'b', title: 'B' })
    await upsertBook({ id: 'c', title: 'C' })
    await removeBooks(['b'])
    expect((await getBooks()).map((b) => b.id)).toEqual(['a', 'c'])
  })
})
