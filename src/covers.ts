export interface CoverCache {
  get(url: string): Promise<string | null>
  clear(): void
}

export function createCoverCache(fetchBlob: (url: string) => Promise<Blob>): CoverCache {
  const ready = new Map<string, string>()
  const inflight = new Map<string, Promise<string | null>>()

  const get = (url: string): Promise<string | null> => {
    const hit = ready.get(url)
    if (hit) return Promise.resolve(hit)
    const running = inflight.get(url)
    if (running) return running
    const p = fetchBlob(url)
      .then((blob) => {
        const objUrl = URL.createObjectURL(blob)
        ready.set(url, objUrl)
        return objUrl
      })
      .catch(() => null)
      .finally(() => inflight.delete(url))
    inflight.set(url, p)
    return p
  }

  return {
    get,
    clear() {
      for (const u of ready.values()) URL.revokeObjectURL(u)
      ready.clear()
    },
  }
}
