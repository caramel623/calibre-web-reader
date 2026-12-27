import { Preferences } from '@capacitor/preferences'

export interface Settings {
  serverUrl: string
  username: string
  password: string
  downloadDirUri?: string
  downloadDirPath?: string
}

export interface BookRecord {
  id: string
  title?: string
  authors?: string[]
  filePath?: string
  coverUrl?: string
  cfi?: string
  fraction?: number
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
  const books = await loadBooks()
  const i = books.findIndex((b) => b.id === record.id)
  if (i >= 0) books[i] = { ...books[i], ...record }
  else books.push(record)
  await saveBooks(books)
  return books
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
  await upsertBook(record)
}

export function upsertProgress(id: string, cfi: string, fraction: number): Promise<void> {
  pending = { id, cfi, fraction }
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void flushProgressSave(), 500)
  return Promise.resolve()
}
