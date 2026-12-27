import { CapacitorHttp } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { base64ToBytes, bytesToBase64 } from './base64'
import { basicAuthHeader, type Credentials, type OpdsEntry } from './opds'
import { listCustomFiles, readCustomFile, writeToCustomDir } from './storageDir'
import { loadSettings, upsertBook, getBooks, type BookRecord } from './store'
import { convertTxtToEpub } from './txt'

export async function dataToBytes(data: unknown): Promise<Uint8Array<ArrayBuffer>> {
  const tag = Object.prototype.toString.call(data)
  if (tag === '[object Blob]') return new Uint8Array(await (data as Blob).arrayBuffer())
  if (ArrayBuffer.isView(data))
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
  if (tag === '[object ArrayBuffer]') return new Uint8Array(data as ArrayBuffer)
  if (typeof data === 'string') return base64ToBytes(data)
  throw new Error('Unexpected HTTP response data')
}

export async function fetchBlobWithAuth(url: string, creds: Credentials): Promise<Blob> {
  const res = await CapacitorHttp.get({
    url,
    headers: { Authorization: basicAuthHeader(creds) },
    responseType: 'blob',
  })
  if (res.status < 200 || res.status >= 300) throw new Error(`Download failed: ${res.status}`)
  const bytes = await dataToBytes(res.data)
  return new Blob([bytes], { type: 'application/octet-stream' })
}

export function bookFilePath(id: string): string {
  return 'books/' + id.replace(/[^A-Za-z0-9._-]/g, '_') + '.epub'
}

export async function downloadBook(entry: OpdsEntry, creds: Credentials): Promise<BookRecord> {
  if (!entry.downloadUrl) throw new Error('Entry has no download link')
  const blob = await fetchBlobWithAuth(entry.downloadUrl, creds)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  if (!isZip) throw new Error('Downloaded data is not an EPUB (bad signature)')
  const internalPath = bookFilePath(entry.id)
  const writeInternal = async (): Promise<string> => {
    await Filesystem.mkdir({ path: 'books', directory: Directory.Data, recursive: true })
    await Filesystem.writeFile({
      path: internalPath,
      directory: Directory.Data,
      data: bytesToBase64(bytes),
    })
    return internalPath
  }
  const settings = await loadSettings()
  let filePath: string
  if (settings.downloadDirUri) {
    try {
      const name = internalPath.split('/').pop()!
      filePath = await writeToCustomDir(settings.downloadDirUri, name, bytes)
    } catch {
      filePath = await writeInternal()
    }
  } else {
    filePath = await writeInternal()
  }
  const record: BookRecord = {
    id: entry.id,
    title: entry.title,
    authors: entry.authors,
    filePath,
    downloadUrl: entry.downloadUrl,
    coverUrl: entry.coverUrl,
    format: 'epub',
  }
  await upsertBook(record)
  return record
}

function hashString(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0
  return h.toString(16)
}

function sanitizeName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'book'
}

async function storeBookBytes(
  bytes: Uint8Array,
  baseName: string,
  ext: string,
  format: 'epub' | 'pdf',
): Promise<BookRecord> {
  const uuid =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.floor(Math.random() * 1e9)}`
  const id = 'manual:' + uuid
  const fileName = sanitizeName(baseName) + '.' + ext
  const settings = await loadSettings()
  let filePath: string
  if (settings.downloadDirUri) {
    try {
      filePath = await writeToCustomDir(settings.downloadDirUri, fileName, bytes)
    } catch {
      filePath = await writeInternal(id, ext, bytes)
    }
  } else {
    filePath = await writeInternal(id, ext, bytes)
  }
  const record: BookRecord = { id, title: baseName, authors: [], filePath, format }
  await upsertBook(record)
  return record
}

async function writeInternal(id: string, ext: string, bytes: Uint8Array): Promise<string> {
  const path = 'books/' + sanitizeName(id) + '.' + ext
  await Filesystem.mkdir({ path: 'books', directory: Directory.Data, recursive: true })
  await Filesystem.writeFile({
    path,
    directory: Directory.Data,
    data: bytesToBase64(bytes),
  })
  return path
}

export async function importBookFile(uri: string, name: string): Promise<BookRecord> {
  const blob = await readCustomFile(uri)
  const ext = name.toLowerCase().split('.').pop() ?? ''
  const base = name.replace(/\.[^.]+$/, '') || 'book'
  if (ext === 'txt') {
    const epub = await convertTxtToEpub(blob, base)
    const bytes = new Uint8Array(await epub.arrayBuffer())
    return storeBookBytes(bytes, base, 'epub', 'epub')
  }
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (ext === 'pdf') return storeBookBytes(bytes, base, 'pdf', 'pdf')
  if (ext === 'epub' || ext === 'zip') return storeBookBytes(bytes, base, 'epub', 'epub')
  throw new Error(`不支援的檔案格式：${ext || '(無副檔名)'}`)
}

export async function scanCustomLibrary(): Promise<BookRecord[]> {
  const settings = await loadSettings()
  const treeUri = settings.downloadDirUri
  if (!treeUri) return []
  let files: { uri: string; name: string }[] = []
  try {
    files = await listCustomFiles(treeUri)
  } catch {
    return []
  }
  const existing = await getBooks()
  const byPath = new Set(existing.map((b) => b.filePath))
  const epubNames = new Set(
    files.filter((f) => f.name.toLowerCase().endsWith('.epub')).map((f) => f.name.toLowerCase()),
  )
  const added: BookRecord[] = []
  for (const f of files) {
    const ext = f.name.toLowerCase().split('.').pop() ?? ''
    if (!['epub', 'pdf', 'txt'].includes(ext)) continue
    if (byPath.has(f.uri)) continue
    const base = f.name.replace(/\.[^.]+$/, '')
    try {
      if (ext === 'txt') {
        if (epubNames.has((base + '.epub').toLowerCase())) continue
        const blob = await readCustomFile(f.uri)
        const epub = await convertTxtToEpub(blob, base)
        const bytes = new Uint8Array(await epub.arrayBuffer())
        const uri = await writeToCustomDir(treeUri, base + '.epub', bytes)
        const rec: BookRecord = {
          id: 'file:' + hashString(f.uri),
          title: base,
          authors: [],
          filePath: uri,
          format: 'epub',
        }
        await upsertBook(rec)
        added.push(rec)
      } else {
        const rec: BookRecord = {
          id: 'file:' + hashString(f.uri),
          title: base,
          authors: [],
          filePath: f.uri,
          format: ext === 'pdf' ? 'pdf' : 'epub',
        }
        await upsertBook(rec)
        added.push(rec)
      }
    } catch {
      // skip unreadable entries (e.g. permission lost)
    }
  }
  return added
}

export async function readBookBlob(filePath: string): Promise<Blob> {
  if (filePath.startsWith('content://')) return readCustomFile(filePath)
  const result = await Filesystem.readFile({ path: filePath, directory: Directory.Data })
  if (typeof result.data === 'string')
    return new Blob([base64ToBytes(result.data)], { type: 'application/epub+zip' })
  return result.data
}
