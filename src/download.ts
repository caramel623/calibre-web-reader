import { Directory, Filesystem } from '@capacitor/filesystem'
import { basicAuthHeader, type Credentials, type OpdsEntry } from './opds'
import { upsertBook, type BookRecord } from './store'

export function bookFilePath(id: string): string {
  return 'books/' + id.replace(/[^A-Za-z0-9._-]/g, '_') + '.epub'
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

export async function downloadBook(entry: OpdsEntry, creds: Credentials): Promise<BookRecord> {
  if (!entry.downloadUrl) throw new Error('Entry has no download link')
  const res = await fetch(entry.downloadUrl, {
    headers: { Authorization: basicAuthHeader(creds) },
  })
  if (!res.ok) throw new Error(`Download failed: ${res.status} ${res.statusText}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  if (!isZip) throw new Error('Downloaded data is not an EPUB (bad signature)')
  const filePath = bookFilePath(entry.id)
  await Filesystem.writeFile({
    path: filePath,
    directory: Directory.Data,
    data: bytesToBase64(bytes),
  })
  const record: BookRecord = {
    id: entry.id,
    title: entry.title,
    authors: entry.authors,
    filePath,
    coverUrl: entry.coverUrl,
  }
  await upsertBook(record)
  return record
}

export async function readBookBlob(filePath: string): Promise<Blob> {
  const result = await Filesystem.readFile({ path: filePath, directory: Directory.Data })
  if (typeof result.data === 'string') {
    const bin = atob(result.data)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new Blob([bytes], { type: 'application/epub+zip' })
  }
  return result.data
}
