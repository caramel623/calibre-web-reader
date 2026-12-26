export interface OpdsEntry {
  id: string
  title: string
  authors: string[]
  coverUrl?: string
  downloadUrl?: string
}

export interface OpdsFeed {
  title: string
  nextUrl?: string
  searchUrl?: string
  entries: OpdsEntry[]
}

export interface Credentials {
  username: string
  password: string
}

function hashId(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0
  return 'urlhash:' + h.toString(16)
}

function children(el: Element, localName: string): Element[] {
  return [...el.childNodes].filter(
    (n): n is Element => n.nodeType === 1 && (n as Element).localName === localName,
  )
}

function childText(el: Element, localName: string): string {
  const found = children(el, localName)[0]
  return found ? found.textContent?.trim() ?? '' : ''
}

export function parseOpdsFeed(xml: string): OpdsFeed {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('OPDS XML parse error')
  const feed = doc.documentElement

  let nextUrl: string | undefined
  let searchUrl: string | undefined
  for (const link of children(feed, 'link')) {
    const rel = link.getAttribute('rel') ?? ''
    const href = link.getAttribute('href') ?? undefined
    if (rel === 'next') nextUrl = href
    if (rel === 'search') searchUrl = href
  }

  const entries = children(feed, 'entry').map((entry) => {
    const title = childText(entry, 'title')
    let coverUrl: string | undefined
    let downloadUrl: string | undefined
    for (const link of children(entry, 'link')) {
      const rel = link.getAttribute('rel') ?? ''
      const type = link.getAttribute('type') ?? ''
      const href = link.getAttribute('href') ?? undefined
      if (!href) continue
      if (!coverUrl && rel.includes('image/thumbnail')) coverUrl = href
      if (!downloadUrl && (type === 'application/epub+zip' || rel.includes('acquisition'))) {
        downloadUrl = href
      }
    }
    const authors = children(entry, 'author').flatMap((a) => {
      const name = childText(a, 'name')
      return name ? [name] : []
    })
    const id = childText(entry, 'id') || hashId(downloadUrl ?? title)
    return { id, title, authors, coverUrl, downloadUrl }
  })

  return { title: childText(feed, 'title'), nextUrl, searchUrl, entries }
}

export function basicAuthHeader(creds: Credentials): string {
  return 'Basic ' + btoa(`${creds.username}:${creds.password}`)
}

export async function fetchOpds(url: string, creds: Credentials): Promise<OpdsFeed> {
  const res = await fetch(url, { headers: { Authorization: basicAuthHeader(creds) } })
  if (!res.ok) throw new Error(`OPDS request failed: ${res.status} ${res.statusText}`)
  return parseOpdsFeed(await res.text())
}
