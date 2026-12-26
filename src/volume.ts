import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

export type VolumeKey = 'up' | 'down'
export type PageTurn = 'prev' | 'next'

export function mapVolumeKey(key: VolumeKey, invert: boolean): PageTurn {
  if (!invert) return key === 'up' ? 'prev' : 'next'
  return key === 'up' ? 'next' : 'prev'
}

interface VolumeKeysPlugin {
  setEnabled(options: { enabled: boolean }): Promise<void>
  addListener(
    eventName: 'volumeKey',
    listenerFunc: (event: { key: VolumeKey }) => void,
  ): Promise<PluginListenerHandle>
}

const VolumeKeys = registerPlugin<VolumeKeysPlugin>('VolumeKeys')

let listening = false
let onPage: ((turn: PageTurn) => void) | null = null
let isInverted: () => boolean = () => false

export async function bindVolumeKeys(opts: {
  isInverted: () => boolean
  onPage: (turn: PageTurn) => void
}): Promise<void> {
  onPage = opts.onPage
  isInverted = opts.isInverted
  if (listening || !Capacitor.isNativePlatform()) return
  await VolumeKeys.addListener('volumeKey', ({ key }) => {
    onPage?.(mapVolumeKey(key, isInverted()))
  })
  listening = true
}

export async function setVolumeKeysEnabled(enabled: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  await VolumeKeys.setEnabled({ enabled })
}
