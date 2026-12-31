import { beforeEach, describe, expect, test, vi } from 'vitest'

const httpGet = vi.hoisted(() => vi.fn())
vi.mock('@capacitor/core', () => ({
  CapacitorHttp: { get: httpGet },
}))

const customWrite = vi.hoisted(() =>
  vi.fn(async (_treeUri: string, _name: string, _bytes: Uint8Array) => 'content://tree/doc/testbook.epub'),
)
const customRead = vi.hoisted(() => vi.fn(async () => new Blob([])))
const customList = vi.hoisted(() =>
  vi.fn(async (_treeUri: string) => [] as { uri: string; name: string }[]),
)
const customDelete = vi.hoisted(() => vi.fn(async (_uri: string) => {}))
vi.mock('../src/storageDir', () => ({
  writeToCustomDir: customWrite,
  readCustomFile: customRead,
  pickDirectory: vi.fn(),
  listCustomFiles: customList,
  deleteCustomFile: customDelete,
  pickFiles: vi.fn(async () => []),
  createExportFile: vi.fn(),
  pickImportFile: vi.fn(),
  writeTextFile: vi.fn(),
  readTextFile: vi.fn(),
}))

const fsWrites: { path: string; data: string }[] = []
const fsMkdirs: { path: string; recursive?: boolean }[] = []
const fsDelete = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Filesystem: {
    mkdir: vi.fn(async (opts: { path: string; recursive?: boolean }) => {
      fsMkdirs.push({ path: opts.path, recursive: opts.recursive })
    }),
    writeFile: vi.fn(async (opts: { path: string; data: string }) => {
      fsWrites.push({ path: opts.path, data: opts.data })
      return { uri: 'file:///' + opts.path }
    }),
    readFile: vi.fn(),
    deleteFile: fsDelete,
  },
}))

const prefStore = new Map<string, string>()
let prefSetCount = 0
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => ({ value: prefStore.get(key) ?? null })),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => {
      prefSetCount++
      prefStore.set(key, value)
    }),
  },
}))

import {
  bookFilePath,
  deleteLocalBook,
  downloadBook,
  fetchBlobWithAuth,
  importBookFile,
  scanCustomLibrary,
} from '../src/download'
import { hashString } from '../src/hash'
import {
  addBookmark,
  exportRecords,
  flushProgressSave,
  getBook,
  getBooks,
  importRecords,
  loadReaderPrefs,
  mergeImportedBooks,
  removeBookmark,
  upsertBook,
  upsertProgress,
} from '../src/store'

const entry = {
  id: 'urn:uuid:aaa',
  title: '測試小說',
  authors: ['作者甲'],
  downloadUrl: 'https://example.test/book.epub',
}
const creds = { username: 'u', password: 'p' }

function stubFetch(bytes: Uint8Array, ok = true, status = 200) {
  httpGet.mockResolvedValue({
    status: ok ? status : status,
    data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    headers: {},
    url: 'https://example.test/book.epub',
  })
}

beforeEach(() => {
  fsWrites.length = 0
  fsMkdirs.length = 0
  prefStore.clear()
  prefSetCount = 0
  httpGet.mockReset()
  customWrite.mockClear()
  customWrite.mockResolvedValue('content://tree/doc/testbook.epub')
  customRead.mockReset()
  customRead.mockResolvedValue(new Blob([]))
  customList.mockReset()
  customList.mockResolvedValue([])
  customDelete.mockClear()
  vi.useRealTimers()
})

describe('downloadBook', () => {
  test('rejects an HTML error page instead of saving it as EPUB', async () => {
    stubFetch(new TextEncoder().encode('<html><body>login</body></html>'))
    await expect(downloadBook(entry, creds)).rejects.toThrow(/not an EPUB/)
    expect(fsWrites).toHaveLength(0)
  })

  test('rejects on HTTP error status', async () => {
    stubFetch(new Uint8Array([0x50, 0x4b, 3, 4]), false, 401)
    await expect(downloadBook(entry, creds)).rejects.toThrow(/401/)
    expect(fsWrites).toHaveLength(0)
  })

  test('creates the books directory before writing (fresh install)', async () => {
    stubFetch(new Uint8Array([0x50, 0x4b, 3, 4, 1]))
    await downloadBook(entry, creds)
    expect(fsMkdirs).toEqual([{ path: 'books', recursive: true }])
    expect(fsWrites).toHaveLength(1)
  })

  test('writes to the custom directory when one is configured', async () => {
    prefStore.set(
      'settings',
      JSON.stringify({
        serverUrl: '',
        username: '',
        password: '',
        downloadDirUri: 'content://tree/root',
        downloadDirPath: '/storage/emulated/0/Download/Books',
      }),
    )
    customWrite.mockClear()
    stubFetch(new Uint8Array([0x50, 0x4b, 3, 4, 9, 9]))
    const rec = await downloadBook(entry, creds)
    expect(customWrite).toHaveBeenCalledTimes(1)
    expect(rec.filePath).toBe('content://tree/doc/testbook.epub')
    expect(fsWrites).toHaveLength(0)
    expect(fsMkdirs).toHaveLength(0)
  })

  test('falls back to internal storage when the custom directory write fails', async () => {
    prefStore.set(
      'settings',
      JSON.stringify({
        serverUrl: '',
        username: '',
        password: '',
        downloadDirUri: 'content://tree/root',
      }),
    )
    customWrite.mockRejectedValueOnce(new Error('permission revoked'))
    stubFetch(new Uint8Array([0x50, 0x4b, 3, 4, 7, 7]))
    const rec = await downloadBook(entry, creds)
    expect(rec.filePath).toBe('books/urn_uuid_aaa-' + hashString('urn:uuid:aaa') + '.epub')
    expect(fsWrites).toHaveLength(1)
  })

  test('saves a ZIP-magic payload and returns a book record', async () => {
    stubFetch(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]))
    const rec = await downloadBook(entry, creds)
    expect(rec.id).toBe('urn:uuid:aaa')
    expect(rec.downloadUrl).toBe(entry.downloadUrl)
    expect(rec.title).toBe('測試小說')
    expect(rec.filePath).toBe('books/urn_uuid_aaa-' + hashString('urn:uuid:aaa') + '.epub')
    expect(fsWrites).toHaveLength(1)
    expect(atob(fsWrites[0].data)).toContain('PK')
  })

  test('resolves a root-relative download URL against the server and keeps auth', async () => {
    prefStore.set(
      'settings',
      JSON.stringify({ serverUrl: 'https://book.example/opds', username: 'u', password: 'p' }),
    )
    stubFetch(new Uint8Array([0x50, 0x4b, 3, 4, 1]))
    const rec = await downloadBook({ ...entry, downloadUrl: '/opds/download/1' }, creds)
    expect(httpGet.mock.calls[0][0].url).toBe('https://book.example/opds/download/1')
    expect(httpGet.mock.calls[0][0].headers.Authorization).toMatch(/^Basic /)
    expect(rec.downloadUrl).toBe('https://book.example/opds/download/1')
  })
})

describe('bookFilePath', () => {
  test('appends a hash so ids that sanitize to the same name do not collide', () => {
    expect(bookFilePath('urn:uuid:a')).not.toBe(bookFilePath('urn_uuid_a'))
    expect(bookFilePath('urn:uuid:aaa')).toBe(
      'books/urn_uuid_aaa-' + hashString('urn:uuid:aaa') + '.epub',
    )
  })
})

describe('loadReaderPrefs defaults', () => {
  test('defaults to night theme when the system is in dark mode', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, media: '(prefers-color-scheme: dark)' })),
    )
    const prefs = await loadReaderPrefs()
    expect(prefs.theme).toBe('night')
    vi.unstubAllGlobals()
  })

  test('defaults to paper theme in light mode', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false, media: '(prefers-color-scheme: dark)' })),
    )
    const prefs = await loadReaderPrefs()
    expect(prefs.theme).toBe('paper')
    vi.unstubAllGlobals()
  })
})

describe('bookmarks and import/export', () => {
  test('adds and removes a bookmark without clobbering progress', async () => {
    await upsertBook({ id: 'b1', title: '書', filePath: 'books/b1.epub', cfi: 'epubcfi(/6/2)', fraction: 0.3 })
    await addBookmark('b1', { cfi: 'epubcfi(/6/4)', label: '第二章', createdAt: 100 })
    await addBookmark('b1', { cfi: 'epubcfi(/6/4)', label: '重複', createdAt: 200 })
    let rec = await getBook('b1')
    expect(rec?.bookmarks).toEqual([{ cfi: 'epubcfi(/6/4)', label: '第二章', createdAt: 100 }])
    expect(rec?.fraction).toBe(0.3)
    await removeBookmark('b1', 'epubcfi(/6/4)')
    rec = await getBook('b1')
    expect(rec?.bookmarks).toEqual([])
  })

  test('mergeImportedBooks keeps local file location, takes imported progress', () => {
    const local = [
      { id: 'b1', title: '書', filePath: 'books/b1.epub', downloadUrl: 'https://x/1', cfi: 'epubcfi(/6/2)', fraction: 0.1 },
    ]
    const imported = [
      {
        id: 'b1',
        filePath: 'content://old/b1.epub',
        cfi: 'epubcfi(/6/9)',
        fraction: 0.8,
        bookmarks: [{ cfi: 'epubcfi(/6/9)', label: 'L', createdAt: 1 }],
      },
      { id: 'b2', title: '新書', fraction: 0.5 },
    ]
    const merged = mergeImportedBooks(local, imported)
    const b1 = merged.find((b) => b.id === 'b1')!
    expect(b1.filePath).toBe('books/b1.epub')
    expect(b1.downloadUrl).toBe('https://x/1')
    expect(b1.fraction).toBe(0.8)
    expect(b1.bookmarks).toHaveLength(1)
    expect(merged.find((b) => b.id === 'b2')?.title).toBe('新書')
  })

  test('export then import round-trips progress and bookmarks', async () => {
    await upsertBook({
      id: 'b9',
      title: '匯出書',
      filePath: 'books/b9.epub',
      cfi: 'epubcfi(/6/3)',
      fraction: 0.42,
      bookmarks: [{ cfi: 'epubcfi(/6/3)', label: 'X', createdAt: 5 }],
    })
    const json = await exportRecords()
    prefStore.delete('books')
    const count = await importRecords(json)
    expect(count).toBe(1)
    const rec = await getBook('b9')
    expect(rec?.fraction).toBe(0.42)
    expect(rec?.bookmarks).toHaveLength(1)
  })
})

describe('importBookFile', () => {
  test('rejects an .epub that is not a ZIP archive', async () => {
    customRead.mockResolvedValueOnce(new Blob(['<html>login</html>'], { type: 'text/html' }))
    await expect(importBookFile('content://x/bad', '假的.epub')).rejects.toThrow(/EPUB/)
    expect(fsWrites).toHaveLength(0)
  })

  test('rejects a .pdf without a PDF header', async () => {
    customRead.mockResolvedValueOnce(new Blob(['not a pdf'], { type: 'application/octet-stream' }))
    await expect(importBookFile('content://x/bad', '假的.pdf')).rejects.toThrow(/PDF/)
    expect(fsWrites).toHaveLength(0)
  })

  test('gives two same-name imports distinct stored file names', async () => {
    prefStore.set(
      'settings',
      JSON.stringify({ serverUrl: '', username: '', password: '', downloadDirUri: 'content://tree/root' }),
    )
    customRead
      .mockResolvedValueOnce(new Blob(['%PDF-1.4 one'], { type: 'application/pdf' }))
      .mockResolvedValueOnce(new Blob(['%PDF-1.4 two'], { type: 'application/pdf' }))
    await importBookFile('content://x/1', '第1卷.pdf')
    await importBookFile('content://x/2', '第1卷.pdf')
    const names = customWrite.mock.calls.map((c) => c[1])
    expect(names).toHaveLength(2)
    expect(names[0]).not.toBe(names[1])
    expect(names[0]).toMatch(/^第1卷.*\.pdf$/)
  })

  test('converts a TXT file to EPUB in internal storage', async () => {
    customRead.mockResolvedValueOnce(
      new Blob(['第一章 開始\n\n內容一。\n\n內容二。'], { type: 'text/plain' }),
    )
    const rec = await importBookFile('content://x/1', '我的小說.txt')
    expect(rec.title).toBe('我的小說')
    expect(rec.format).toBe('epub')
    expect(rec.filePath).toMatch(/\.epub$/)
    expect(fsWrites).toHaveLength(1)
    expect(atob(fsWrites[0].data)).toContain('PK')
  })

  test('imports a PDF file as-is into the custom directory', async () => {
    prefStore.set(
      'settings',
      JSON.stringify({ serverUrl: '', username: '', password: '', downloadDirUri: 'content://tree/root' }),
    )
    customRead.mockResolvedValueOnce(new Blob(['%PDF-1.4 fake'], { type: 'application/pdf' }))
    const rec = await importBookFile('content://x/2', '文件資料.pdf')
    expect(rec.format).toBe('pdf')
    expect(rec.filePath).toBe('content://tree/doc/testbook.epub')
    expect(customWrite.mock.calls[0][1]).toMatch(/\.pdf$/)
  })
})

describe('scanCustomLibrary', () => {
  const setDir = () =>
    prefStore.set(
      'settings',
      JSON.stringify({ serverUrl: '', username: '', password: '', downloadDirUri: 'content://tree/root' }),
    )

  test('imports PDF and skips already-imported paths', async () => {
    setDir()
    customList.mockResolvedValueOnce([
      { uri: 'content://tree/a.pdf', name: 'A.pdf' },
      { uri: 'content://tree/b.pdf', name: 'B.pdf' },
    ])
    await upsertBook({ id: 'old', title: 'A', filePath: 'content://tree/a.pdf', format: 'pdf' })
    const { added, failed } = await scanCustomLibrary()
    expect(failed).toEqual([])
    expect(added.map((r) => r.title)).toEqual(['B'])
    expect(added[0].format).toBe('pdf')
    expect(added[0].filePath).toBe('content://tree/b.pdf')
    expect(added[0].id.startsWith('file:')).toBe(true)
  })

  test('skips a TXT when an EPUB with the same base name already exists', async () => {
    setDir()
    customList.mockResolvedValueOnce([
      { uri: 'content://tree/x.txt', name: '書.txt' },
      { uri: 'content://tree/x.epub', name: '書.epub' },
    ])
    const { added, failed } = await scanCustomLibrary()
    expect(failed).toEqual([])
    expect(added.map((r) => r.filePath)).toEqual(['content://tree/x.epub'])
    expect(customRead).not.toHaveBeenCalled()
  })

  test('skips a TXT whose sanitized output name matches an existing EPUB', async () => {
    setDir()
    customList.mockResolvedValueOnce([
      { uri: 'content://tree/colon.txt', name: 'a:b.txt' },
      { uri: 'content://tree/san.epub', name: 'a_b.epub' },
    ])
    const { added, failed } = await scanCustomLibrary()
    expect(failed).toEqual([])
    expect(added.map((r) => r.filePath)).toEqual(['content://tree/san.epub'])
    expect(customRead).not.toHaveBeenCalled()
    expect(customWrite).not.toHaveBeenCalled()
  })

  test('converts a lone TXT to EPUB and records the new EPUB path', async () => {
    setDir()
    customList.mockResolvedValueOnce([{ uri: 'content://tree/t.txt', name: '小說.txt' }])
    customRead.mockResolvedValueOnce(new Blob(['第一章 開始\n\n內容。'], { type: 'text/plain' }))
    customWrite.mockResolvedValueOnce('content://tree/doc/convert.epub')
    const { added, failed } = await scanCustomLibrary()
    expect(failed).toEqual([])
    expect(added.map((r) => r.title)).toEqual(['小說'])
    expect(added[0].filePath).toBe('content://tree/doc/convert.epub')
    expect(added[0].format).toBe('epub')
    expect(customWrite.mock.calls[0][1]).toBe('小說.epub')
  })

  test('reports files it could not read in failed and keeps scanning', async () => {
    setDir()
    customList.mockResolvedValueOnce([
      { uri: 'content://tree/a.epub', name: 'A.epub' },
      { uri: 'content://tree/b.txt', name: 'B.txt' },
    ])
    customRead.mockRejectedValueOnce(new Error('permission revoked'))
    const { added, failed } = await scanCustomLibrary()
    expect(added.map((r) => r.title)).toEqual(['A'])
    expect(failed).toEqual(['B.txt'])
  })

  test('drops scanned file: records whose file is no longer in the folder', async () => {
    setDir()
    await upsertBook({ id: 'file:gone', title: '不見了', filePath: 'content://tree/gone.epub' })
    await upsertBook({ id: 'manual:keep', title: '手動', filePath: 'content://tree/manual.epub' })
    await upsertBook({ id: 'urn:keep', title: 'OPDS', filePath: 'content://tree/opds.epub' })
    customList.mockResolvedValueOnce([])
    const { failed } = await scanCustomLibrary()
    expect(failed).toEqual([])
    expect((await getBooks()).map((b) => b.id)).toEqual(['manual:keep', 'urn:keep'])
  })

  test('keeps everything when listing fails or no folder is set', async () => {
    prefStore.clear()
    await upsertBook({ id: 'file:x', title: 'X', filePath: 'content://tree/x.epub' })
    const { added, failed } = await scanCustomLibrary()
    expect(added).toEqual([])
    expect(failed).toEqual([])
    expect((await getBooks()).map((b) => b.id)).toEqual(['file:x'])
  })
})

describe('deleteLocalBook', () => {
  test('keeps the record when the file delete fails (e.g. permission denied)', async () => {
    await upsertBook({ id: 'b-del', title: '刪不掉', filePath: 'books/b-del.epub' })
    fsDelete.mockRejectedValueOnce(new Error('permission denied'))
    await expect(deleteLocalBook({ id: 'b-del', title: '刪不掉', filePath: 'books/b-del.epub' })).rejects.toThrow(
      /permission denied/,
    )
    expect((await getBooks()).map((b) => b.id)).toContain('b-del')
  })

  test('removes the record when the file is already gone (not found)', async () => {
    await upsertBook({ id: 'b-gone', title: '已消失', filePath: 'books/b-gone.epub' })
    fsDelete.mockRejectedValueOnce(new Error('ENOENT: no such file or directory'))
    await deleteLocalBook({ id: 'b-gone', title: '已消失', filePath: 'books/b-gone.epub' })
    expect((await getBooks()).map((b) => b.id)).not.toContain('b-gone')
  })
})

describe('fetchBlobWithAuth', () => {
  test('sends Authorization only to the server origin', async () => {
    httpGet.mockResolvedValue({ status: 200, data: new Uint8Array([1, 2, 3]), headers: {}, url: 'x' })
    await fetchBlobWithAuth('https://cdn.example/cover.jpg', creds, 'https://book.example/opds')
    await fetchBlobWithAuth('https://book.example/cover.jpg', creds, 'https://book.example/opds')
    expect(httpGet.mock.calls[0][0].headers).toEqual({})
    expect(httpGet.mock.calls[1][0].headers.Authorization).toMatch(/^Basic /)
  })
})

describe('upsertProgress', () => {
  test('debounces rapid saves into one write with the latest CFI', async () => {
    vi.useFakeTimers()
    void upsertProgress('b1', 'epubcfi(/6/2)', 0.1)
    void upsertProgress('b1', 'epubcfi(/6/4)', 0.2)
    await vi.advanceTimersByTimeAsync(600)
    expect(prefSetCount).toBe(1)
    const books = JSON.parse(prefStore.get('books') ?? '[]')
    expect(books).toEqual([
      { id: 'b1', cfi: 'epubcfi(/6/4)', fraction: 0.2, updatedAt: expect.any(Number) },
    ])
  })

  test('flushProgressSave writes immediately', async () => {
    void upsertProgress('b2', 'epubcfi(/6/8)', 0.5)
    await flushProgressSave()
    const books = JSON.parse(prefStore.get('books') ?? '[]')
    expect(books[0].cfi).toBe('epubcfi(/6/8)')
  })
})
