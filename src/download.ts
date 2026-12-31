import { CapacitorHttp } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { base64ToBytes, bytesToBase64 } from './base64'
import { hashString } from './hash'
import { basicAuthHeader, sameOrigin, type Credentials, type OpdsEntry } from './opds'
import { deleteCustomFile, listCustomFiles, readCustomFile, writeToCustomDir } from './storageDir'
import { loadSettings, removeBooks, upsertBook, getBooks, type BookRecord } from './store'
import { convertTxtToEpub } from './txt'

export function isZipBytes(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
}

function isPdfBytes(bytes: Uint8Array): boolean {
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d
}

export async function dataToBytes(data: unknown): Promise<Uint8Array<ArrayBuffer>> {
  const tag = Object.prototype.toString.call(data)
  if (tag === '[object Blob]') return new Uint8Array(await (data as Blob).arrayBuffer())
  if (ArrayBuffer.isView(data))
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
  if (tag === '[object ArrayBuffer]') return new Uint8Array(data as ArrayBuffer)
  if (typeof data === 'string') return base64ToBytes(data)
  throw new Error('Unexpected HTTP response data')
}

export async function fetchBlobWithAuth(
  url: string,
  creds: Credentials,
  authBase?: string,
): Promise<Blob> {
  // Only send credentials to the server itself; feed links may point elsewhere.
  // No authBase means the caller already vetted the URL (older call convention).
  const allowAuth = authBase ? sameOrigin(url, authBase) : true
  const res = await CapacitorHttp.get({
    url,
    headers: allowAuth ? { Authorization: basicAuthHeader(creds) } : {},
    responseType: 'blob',
  })
  if (res.status < 200 || res.status >= 300) throw new Error(`Download failed: ${res.status}`)
  const bytes = await dataToBytes(res.data)
  return new Blob([bytes], { type: 'application/octet-stream' })
}

export function bookFilePath(id: string): string {
  // Hash suffix: sanitizing alone collides (e.g. "urn:uuid:a" vs "urn_uuid_a").
  return 'books/' + id.replace(/[^A-Za-z0-9._-]/g, '_') + '-' + hashString(id) + '.epub'
}

export async function downloadBook(entry: OpdsEntry, creds: Credentials): Promise<BookRecord> {
  if (!entry.downloadUrl) throw new Error('Entry has no download link')
  const settings = await loadSettings()
  // OPDS feeds may carry root-relative links; resolve them against the server.
  const downloadUrl = /^[a-z][a-z0-9+.-]*:/i.test(entry.downloadUrl)
    ? entry.downloadUrl
    : new URL(entry.downloadUrl, settings.serverUrl).toString()
  const blob = await fetchBlobWithAuth(downloadUrl, creds, settings.serverUrl)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (!isZipBytes(bytes)) throw new Error('Downloaded data is not an EPUB (bad signature)')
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
    downloadUrl,
    coverUrl: entry.coverUrl,
    format: 'epub',
  }
  await upsertBook(record)
  return record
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
  // Unique suffix so two imports with the same file name never overwrite each other.
  const fileName = `${sanitizeName(baseName)}-${id.slice(-6)}.${ext}`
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
  if (ext === 'pdf') {
    if (!isPdfBytes(bytes)) throw new Error('這不是有效的 PDF 檔案')
    return storeBookBytes(bytes, base, 'pdf', 'pdf')
  }
  if (ext === 'epub' || ext === 'zip') {
    if (!isZipBytes(bytes)) throw new Error('這不是有效的 EPUB 檔案')
    return storeBookBytes(bytes, base, 'epub', 'epub')
  }
  throw new Error(`不支援的檔案格式：${ext || '(無副檔名)'}`)
}

export async function deleteLocalBook(record: BookRecord): Promise<void> {
  const path = record.filePath
  if (path) {
    try {
      if (path.startsWith('content://')) await deleteCustomFile(path)
      else await Filesystem.deleteFile({ path, directory: Directory.Data })
    } catch (err) {
      // Deleting an already-gone file is fine; other errors (e.g. permission
      // denied) must surface so the record is kept and the user can retry.
      const msg = err instanceof Error ? err.message : String(err)
      if (!/not\s*found|no such file|does not exist|不存在/i.test(msg)) throw err
    }
  }
  await removeBooks([record.id])
}

export async function scanCustomLibrary(): Promise<{ added: BookRecord[]; failed: string[] }> {
  const settings = await loadSettings()
  const treeUri = settings.downloadDirUri
  if (!treeUri) return { added: [], failed: [] }
  let files: { uri: string; name: string }[] = []
  try {
    files = await listCustomFiles(treeUri)
  } catch {
    return { added: [], failed: [] }
  }
  const existing = await getBooks()
  const listed = new Set(files.map((f) => f.uri))
  const stale = existing
    .filter((b) => b.id.startsWith('file:') && b.filePath && !listed.has(b.filePath))
    .map((b) => b.id)
  if (stale.length) await removeBooks(stale)
  const byPath = new Set(existing.map((b) => b.filePath))
  const epubNames = new Set(
    files.filter((f) => f.name.toLowerCase().endsWith('.epub')).map((f) => f.name.toLowerCase()),
  )
  const added: BookRecord[] = []
  const failed: string[] = []
  for (const f of files) {
    const ext = f.name.toLowerCase().split('.').pop() ?? ''
    if (!['epub', 'pdf', 'txt'].includes(ext)) continue
    if (byPath.has(f.uri)) continue
    const base = f.name.replace(/\.[^.]+$/, '')
    try {
      if (ext === 'txt') {
        // Check the sanitized output name: an existing "a_b.epub" must not be
        // overwritten by converting "a:b.txt", nor by a sibling TXT whose
        // name sanitizes to the same target within this same scan.
        const outName = sanitizeName(base) + '.epub'
        if (epubNames.has(outName.toLowerCase())) continue
        const blob = await readCustomFile(f.uri)
        const epub = await convertTxtToEpub(blob, base)
        const bytes = new Uint8Array(await epub.arrayBuffer())
        const uri = await writeToCustomDir(treeUri, outName, bytes)
        epubNames.add(outName.toLowerCase())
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
      // unreadable entry (e.g. permission lost): report it, keep scanning
      failed.push(f.name)
    }
  }
  return { added, failed }
}

export async function readBookBlob(filePath: string): Promise<Blob> {
  if (filePath.startsWith('content://')) return readCustomFile(filePath)
  const result = await Filesystem.readFile({ path: filePath, directory: Directory.Data })
  const type = filePath.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/epub+zip'
  if (typeof result.data === 'string') return new Blob([base64ToBytes(result.data)], { type })
  return result.data
}
