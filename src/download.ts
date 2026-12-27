import { CapacitorHttp } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { base64ToBytes, bytesToBase64 } from './base64'
import { basicAuthHeader, type Credentials, type OpdsEntry } from './opds'
import { readCustomFile, writeToCustomDir } from './storageDir'
import { loadSettings, upsertBook, type BookRecord } from './store'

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
  }
  await upsertBook(record)
  return record
}

export async function readBookBlob(filePath: string): Promise<Blob> {
  if (filePath.startsWith('content://')) return readCustomFile(filePath)
  const result = await Filesystem.readFile({ path: filePath, directory: Directory.Data })
  if (typeof result.data === 'string')
    return new Blob([base64ToBytes(result.data)], { type: 'application/epub+zip' })
  return result.data
}
