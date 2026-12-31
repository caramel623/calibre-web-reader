import { CapacitorHttp } from '@capacitor/core'
import { hashString } from './hash'

export interface OpdsEntry {
  id: string
  title: string
  authors: string[]
  coverUrl?: string
  downloadUrl?: string
  navUrl?: string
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
    let navUrl: string | undefined
    for (const link of children(entry, 'link')) {
      const rel = link.getAttribute('rel') ?? ''
      const type = link.getAttribute('type') ?? ''
      const href = link.getAttribute('href') ?? undefined
      if (!href) continue
      if (!coverUrl && rel.includes('image/thumbnail')) coverUrl = href
      if (!downloadUrl && type === 'application/epub+zip') downloadUrl = href
      if (!navUrl && type.includes('atom+xml')) navUrl = href
    }
    // Entries whose only acquisition link is a navigation catalog have no
    // downloadable file; navUrl above already captured it. Fall back to a
    // rel=acquisition link only when it is not an atom catalog.
    if (!downloadUrl && !navUrl) {
      for (const link of children(entry, 'link')) {
        const rel = link.getAttribute('rel') ?? ''
        const href = link.getAttribute('href') ?? undefined
        if (href && rel.includes('acquisition')) downloadUrl = href
      }
    }
    const authors = children(entry, 'author').flatMap((a) => {
      const name = childText(a, 'name')
      return name ? [name] : []
    })
    const id = childText(entry, 'id') || 'urlhash:' + hashString(downloadUrl ?? navUrl ?? title)
    return { id, title, authors, coverUrl, downloadUrl, navUrl }
  })

  return { title: childText(feed, 'title'), nextUrl, searchUrl, entries }
}

export function basicAuthHeader(creds: Credentials): string {
  const bytes = new TextEncoder().encode(`${creds.username}:${creds.password}`)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return 'Basic ' + btoa(bin)
}

export function normalizeOpdsUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  try {
    const u = new URL(trimmed)
    if (u.pathname === '/' || u.pathname === '') u.pathname = '/opds'
    return u.toString().replace(/\/+$/, '')
  } catch {
    return trimmed
  }
}

export function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin
  } catch {
    return false
  }
}

export async function fetchOpds(
  url: string,
  creds: Credentials,
  authBase: string,
): Promise<OpdsFeed> {
  // Native HTTP (CapacitorHttp) bypasses WebView CORS: Calibre-Web does not
  // answer CORS preflights. Only send credentials to the configured server
  // origin; feed links (e.g. next pages) may point elsewhere.
  const target = normalizeOpdsUrl(url)
  const res = await CapacitorHttp.get({
    url: target,
    headers: sameOrigin(target, authBase) ? { Authorization: basicAuthHeader(creds) } : {},
    responseType: 'text',
  })
  if (res.status < 200 || res.status >= 300)
    throw new Error(`OPDS request failed: ${res.status}`)
  const text = typeof res.data === 'string' ? res.data : String(res.data ?? '')
  if (/^\s*<!doctype html|^\s*<html/i.test(text))
    throw new Error(
      '伺服器回應的是登入頁面而非 OPDS 目錄：請確認網址包含 /opds，且使用者名稱與密碼正確',
    )
  return parseOpdsFeed(text)
}
