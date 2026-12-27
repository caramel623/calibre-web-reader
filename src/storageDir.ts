import { Capacitor, registerPlugin } from '@capacitor/core'
import { base64ToBytes, bytesToBase64 } from './base64'

export interface PickedDirectory {
  uri: string
  path: string
}

interface StorageDirPlugin {
  pickDirectory(): Promise<PickedDirectory>
  writeFile(options: { treeUri: string; name: string; data: string }): Promise<{ uri: string }>
  readFile(options: { uri: string }): Promise<{ data: string }>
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
