import { Preferences } from '@capacitor/preferences'

// Serializes every read-modify-write so concurrent writers cannot clobber each other.
let writeChain: Promise<unknown> = Promise.resolve()

function enqueueWrite<T>(job: () => Promise<T>): Promise<T> {
  const result = writeChain.then(job)
  // A failed job must not stall the queue.
  writeChain = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

export interface Settings {
  serverUrl: string
  username: string
  password: string
  downloadDirUri?: string
  downloadDirPath?: string
}

export interface Bookmark {
  cfi: string
  label: string
  createdAt: number
}

export interface BookRecord {
  id: string
  title?: string
  authors?: string[]
  filePath?: string
  downloadUrl?: string
  coverUrl?: string
  cfi?: string
  fraction?: number
  updatedAt?: number
  bookmarks?: Bookmark[]
  shelfIds?: string[]
  format?: 'epub' | 'pdf'
  pdfPage?: number
}

export interface Shelf {
  id: string
  name: string
}

export function createShelf(list: Shelf[], name: string, id: string): Shelf[] {
  return [...list, { id, name }]
}

export function renameShelf(list: Shelf[], id: string, name: string): Shelf[] {
  return list.map((s) => (s.id === id ? { ...s, name } : s))
}

export function deleteShelf(list: Shelf[], id: string): Shelf[] {
  return list.filter((s) => s.id !== id)
}

export function booksOnShelf(books: BookRecord[], shelfId: string | null): BookRecord[] {
  if (!shelfId) return books
  return books.filter((b) => b.shelfIds?.includes(shelfId))
}

export function setBookShelves(
  books: BookRecord[],
  bookId: string,
  shelfId: string,
  on: boolean,
): BookRecord[] {
  return books.map((b) => {
    if (b.id !== bookId) return b
    const shelfIds = on
      ? [...new Set([...(b.shelfIds ?? []), shelfId])]
      : (b.shelfIds ?? []).filter((s) => s !== shelfId)
    return { ...b, shelfIds }
  })
}

const SHELVES_KEY = 'shelves'

export async function loadShelves(): Promise<Shelf[]> {
  const { value } = await Preferences.get({ key: SHELVES_KEY })
  return value ? (JSON.parse(value) as Shelf[]) : []
}

export async function saveShelves(shelves: Shelf[]): Promise<void> {
  await enqueueWrite(() => saveShelvesRaw(shelves))
}

async function saveShelvesRaw(shelves: Shelf[]): Promise<void> {
  await Preferences.set({ key: SHELVES_KEY, value: JSON.stringify(shelves) })
}

export async function updateBooks(
  fn: (books: BookRecord[]) => BookRecord[],
): Promise<void> {
  await enqueueWrite(async () => {
    await saveBooks(fn(await loadBooks()))
  })
}

export async function removeBooks(ids: string[]): Promise<void> {
  const drop = new Set(ids)
  await updateBooks((books) => books.filter((b) => !drop.has(b.id)))
}

export async function assignBookShelf(bookId: string, shelfId: string, on: boolean): Promise<void> {
  await updateBooks((books) => {
    if (!books.some((b) => b.id === bookId)) return books
    return setBookShelves(books, bookId, shelfId, on)
  })
}

export type ReaderTheme = 'paper' | 'sepia' | 'night'

export interface ReaderPrefs {
  vertical: boolean
  fontFamily: string
  fontSize: number
  theme: ReaderTheme
  invertVolumeKeys: boolean
}

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  vertical: true,
  fontFamily: 'LXGW WenKai TC',
  fontSize: 26,
  theme: 'paper',
  invertVolumeKeys: false,
}

const READER_PREFS_KEY = 'readerPrefs'

export async function loadReaderPrefs(): Promise<ReaderPrefs> {
  const { value } = await Preferences.get({ key: READER_PREFS_KEY })
  if (!value) {
    const systemDark =
      typeof globalThis.matchMedia === 'function' &&
      globalThis.matchMedia('(prefers-color-scheme: dark)').matches
    return { ...DEFAULT_READER_PREFS, theme: systemDark ? 'night' : DEFAULT_READER_PREFS.theme }
  }
  return { ...DEFAULT_READER_PREFS, ...(JSON.parse(value) as Partial<ReaderPrefs>) }
}

export async function saveReaderPrefs(p: ReaderPrefs): Promise<void> {
  await enqueueWrite(() => saveReaderPrefsRaw(p))
}

async function saveReaderPrefsRaw(p: ReaderPrefs): Promise<void> {
  await Preferences.set({ key: READER_PREFS_KEY, value: JSON.stringify(p) })
}

const SETTINGS_KEY = 'settings'
const BOOKS_KEY = 'books'

export async function loadSettings(): Promise<Settings> {
  const { value } = await Preferences.get({ key: SETTINGS_KEY })
  if (!value) return { serverUrl: '', username: '', password: '' }
  return JSON.parse(value) as Settings
}

export async function saveSettings(s: Settings): Promise<void> {
  await enqueueWrite(() => saveSettingsRaw(s))
}

async function saveSettingsRaw(s: Settings): Promise<void> {
  await Preferences.set({ key: SETTINGS_KEY, value: JSON.stringify(s) })
}

async function loadBooks(): Promise<BookRecord[]> {
  const { value } = await Preferences.get({ key: BOOKS_KEY })
  return value ? (JSON.parse(value) as BookRecord[]) : []
}

async function saveBooks(books: BookRecord[]): Promise<void> {
  await Preferences.set({ key: BOOKS_KEY, value: JSON.stringify(books) })
}

export async function upsertBook(record: BookRecord): Promise<BookRecord[]> {
  return enqueueWrite(async () => {
    const books = await loadBooks()
    const i = books.findIndex((b) => b.id === record.id)
    if (i >= 0) books[i] = { ...books[i], ...record }
    else books.push(record)
    await saveBooks(books)
    return books
  })
}

export async function getBooks(): Promise<BookRecord[]> {
  return loadBooks()
}

export async function getBook(id: string): Promise<BookRecord | undefined> {
  return (await loadBooks()).find((b) => b.id === id)
}

let pending: BookRecord | null = null
let timer: ReturnType<typeof setTimeout> | undefined

export async function flushProgressSave(): Promise<void> {
  if (timer) {
    clearTimeout(timer)
    timer = undefined
  }
  if (!pending) return
  const record = pending
  pending = null
  await upsertBook({ ...record, updatedAt: Date.now() })
}

export async function addBookmark(bookId: string, bookmark: Bookmark): Promise<void> {
  await updateBooks((books) => {
    const i = books.findIndex((b) => b.id === bookId)
    if (i < 0) return [...books, { id: bookId, bookmarks: [bookmark] }]
    const bookmarks = books[i].bookmarks ?? []
    if (bookmarks.some((b) => b.cfi === bookmark.cfi)) return books
    return books.map((b, j) => (j === i ? { ...b, bookmarks: [...bookmarks, bookmark] } : b))
  })
}

export async function removeBookmark(bookId: string, cfi: string): Promise<void> {
  await updateBooks((books) => {
    const i = books.findIndex((b) => b.id === bookId)
    if (i < 0) return books
    const bookmarks = (books[i].bookmarks ?? []).filter((b) => b.cfi !== cfi)
    return books.map((b, j) => (j === i ? { ...b, bookmarks } : b))
  })
}

export interface ExportedRecords {
  version: 1
  exportedAt: string
  books: BookRecord[]
  readerPrefs?: ReaderPrefs
  shelves?: Shelf[]
}

export async function exportRecords(): Promise<string> {
  const data: ExportedRecords = {
    version: 1,
    exportedAt: new Date().toISOString(),
    books: await loadBooks(),
    readerPrefs: await loadReaderPrefs(),
    shelves: await loadShelves(),
  }
  return JSON.stringify(data, null, 2)
}

export function mergeImportedBooks(
  local: BookRecord[],
  imported: BookRecord[],
): BookRecord[] {
  const byId = new Map(local.map((b) => [b.id, b]))
  for (const inc of imported) {
    if (typeof inc.id !== 'string') continue
    const cur = byId.get(inc.id)
    if (!cur) {
      byId.set(inc.id, inc)
      continue
    }
    byId.set(inc.id, {
      ...inc,
      ...cur,
      // Local file location always wins; progress/bookmarks come from import.
      filePath: cur.filePath ?? inc.filePath,
      downloadUrl: cur.downloadUrl ?? inc.downloadUrl,
      cfi: inc.cfi ?? cur.cfi,
      fraction: inc.fraction ?? cur.fraction,
      bookmarks: inc.bookmarks ?? cur.bookmarks,
      updatedAt: Math.max(cur.updatedAt ?? 0, inc.updatedAt ?? 0) || undefined,
    })
  }
  return [...byId.values()]
}

const READER_THEMES: ReaderTheme[] = ['paper', 'sepia', 'night']
const READER_FONT_FAMILIES = ['Noto Serif TC', 'LXGW WenKai TC', 'Noto Sans TC']

function sanitizeReaderPrefs(input?: Partial<ReaderPrefs>): ReaderPrefs | null {
  if (!input || typeof input !== 'object') return null
  const theme = READER_THEMES.includes(input.theme as ReaderTheme)
    ? (input.theme as ReaderTheme)
    : DEFAULT_READER_PREFS.theme
  const fontFamily = READER_FONT_FAMILIES.includes(input.fontFamily ?? '')
    ? (input.fontFamily as string)
    : DEFAULT_READER_PREFS.fontFamily
  const fontSize =
    typeof input.fontSize === 'number' && Number.isFinite(input.fontSize)
      ? Math.min(32, Math.max(14, input.fontSize))
      : DEFAULT_READER_PREFS.fontSize
  return {
    vertical:
      typeof input.vertical === 'boolean' ? input.vertical : DEFAULT_READER_PREFS.vertical,
    invertVolumeKeys:
      typeof input.invertVolumeKeys === 'boolean'
        ? input.invertVolumeKeys
        : DEFAULT_READER_PREFS.invertVolumeKeys,
    fontFamily,
    fontSize,
    theme,
  }
}

export async function importRecords(json: string): Promise<number> {
  const data = JSON.parse(json) as Partial<ExportedRecords>
  if (!Array.isArray(data.books)) throw new Error('記錄檔格式錯誤')
  const imported = data.books
  const readerPrefs = sanitizeReaderPrefs(data.readerPrefs)
  const shelves = Array.isArray(data.shelves)
    ? data.shelves.filter((s) => !!s && typeof s.id === 'string' && typeof s.name === 'string')
    : []
  // One queued job: nested enqueueWrite calls would deadlock the chain.
  await enqueueWrite(async () => {
    const merged = mergeImportedBooks(await loadBooks(), imported)
    await saveBooks(merged)
    if (readerPrefs) await saveReaderPrefsRaw(readerPrefs)
    if (shelves.length) {
      const byId = new Map((await loadShelves()).map((s) => [s.id, s]))
      for (const s of shelves) byId.set(s.id, s)
      await saveShelvesRaw([...byId.values()])
    }
  })
  return imported.length
}

export function upsertProgress(id: string, cfi: string, fraction: number): Promise<void> {
  pending = { id, cfi, fraction }
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void flushProgressSave(), 500)
  return Promise.resolve()
}
