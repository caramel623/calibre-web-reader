import { Capacitor, registerPlugin } from '@capacitor/core'
import { base64ToBytes, bytesToBase64 } from './base64'

export interface PickedDirectory {
  uri: string
  path: string
}

export interface CustomFileEntry {
  uri: string
  name: string
}

interface StorageDirPlugin {
  pickDirectory(): Promise<PickedDirectory>
  writeFile(options: { treeUri: string; name: string; data: string }): Promise<{ uri: string }>
  readFile(options: { uri: string }): Promise<{ data: string }>
  deleteFile(options: { uri: string }): Promise<void>
  createFile(options: { name: string }): Promise<PickedDirectory>
  pickFile(): Promise<{ uri: string }>
  writeText(options: { uri: string; text: string }): Promise<void>
  readText(options: { uri: string }): Promise<{ data: string }>
  listFiles(options: { treeUri: string }): Promise<{ files: CustomFileEntry[] }>
  pickFiles(): Promise<{ files: CustomFileEntry[] }>
}

let plugin: StorageDirPlugin | null = null
function getPlugin(): StorageDirPlugin {
  if (!plugin) plugin = registerPlugin<StorageDirPlugin>('StorageDir')
  return plugin
}

export async function pickDirectory(): Promise<PickedDirectory | null> {
  if (!Capacitor.isNativePlatform()) return null
  try {
    return await getPlugin().pickDirectory()
  } catch {
    return null
  }
}

export async function writeToCustomDir(
  treeUri: string,
  name: string,
  bytes: Uint8Array,
): Promise<string> {
  const { uri } = await getPlugin().writeFile({ treeUri, name, data: bytesToBase64(bytes) })
  return uri
}

export async function readCustomFile(uri: string): Promise<Blob> {
  const { data } = await getPlugin().readFile({ uri })
  return new Blob([base64ToBytes(data)], { type: 'application/epub+zip' })
}

export async function deleteCustomFile(uri: string): Promise<void> {
  await getPlugin().deleteFile({ uri })
}

export async function createExportFile(name: string): Promise<PickedDirectory | null> {
  if (!Capacitor.isNativePlatform()) return null
  try {
    return await getPlugin().createFile({ name })
  } catch {
    return null
  }
}

export async function pickImportFile(): Promise<{ uri: string } | null> {
  if (!Capacitor.isNativePlatform()) return null
  try {
    return await getPlugin().pickFile()
  } catch {
    return null
  }
}

export async function writeTextFile(uri: string, text: string): Promise<void> {
  await getPlugin().writeText({ uri, text })
}

export async function readTextFile(uri: string): Promise<string> {
  const { data } = await getPlugin().readText({ uri })
  return data
}

export async function listCustomFiles(treeUri: string): Promise<CustomFileEntry[]> {
  if (!Capacitor.isNativePlatform()) return []
  const { files } = await getPlugin().listFiles({ treeUri })
  return files ?? []
}

export async function pickFiles(): Promise<CustomFileEntry[] | null> {
  if (!Capacitor.isNativePlatform()) return null
  try {
    const { files } = await getPlugin().pickFiles()
    return files ?? []
  } catch {
    return null
  }
}
